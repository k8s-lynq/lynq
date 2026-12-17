/*
Copyright 2025.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package datasource

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSQLiteReadsLatestSnapshotAndRejectsMissingColumns(t *testing.T) {
	snapshot := func(path, uid string) {
		db, err := sql.Open("sqlite", path)
		require.NoError(t, err)
		t.Cleanup(func() { _ = db.Close() })
		_, err = db.Exec(`CREATE TABLE nodes(uid TEXT, active INTEGER, extra TEXT);
            CREATE VIEW "order" AS SELECT * FROM nodes;`)
		require.NoError(t, err)
		_, err = db.Exec("INSERT INTO nodes VALUES (?,1,NULL),('inactive',0,'unused')", uid)
		require.NoError(t, err)
		require.NoError(t, db.Close())
	}
	filename := filepath.Join(t.TempDir(), "rows.db")
	snapshot(filename, "first")
	ds, err := NewDatasource(SourceTypeSQLite, Config{Database: filename})
	require.NoError(t, err)
	t.Cleanup(func() { _ = ds.Close() })
	q := QueryConfig{Table: "order", ValueMappings: ValueMappings{UID: "uid", Activate: "active"}, ExtraMappings: map[string]string{"plan": "extra"}}
	read := func(uid string) {
		rows, err := ds.QueryRows(context.Background(), q)
		require.NoError(t, err)
		require.Equal(t, []NodeRow{{UID: uid, Activate: "1", Extra: map[string]string{"plan": ""}}}, rows.Active)
	}
	read("first")
	snapshot(filename+".next", "second")
	require.NoError(t, os.Rename(filename+".next", filename))
	read("second")
	q.ValueMappings.Activate = "absent"
	_, err = ds.QueryRows(context.Background(), q)
	require.Error(t, err)
	require.NoError(t, os.Remove(filename))
	_, err = ds.QueryRows(context.Background(), q)
	require.Error(t, err)
	_, err = os.Stat(filename)
	require.ErrorIs(t, err, os.ErrNotExist)
}

func TestQueryRowsReportsInactiveUIDsNextToActiveRows(t *testing.T) {
	filename := filepath.Join(t.TempDir(), "rows.db")
	db, err := sql.Open("sqlite", filename)
	require.NoError(t, err)
	_, err = db.Exec(`CREATE TABLE nodes(uid TEXT, active INTEGER);
        INSERT INTO nodes VALUES ('acme',1),('globex',0),('initech',1),('umbrella',0);`)
	require.NoError(t, err)
	require.NoError(t, db.Close())

	ds, err := NewDatasource(SourceTypeSQLite, Config{Database: filename})
	require.NoError(t, err)
	t.Cleanup(func() { _ = ds.Close() })

	result, err := ds.QueryRows(context.Background(), QueryConfig{Table: "nodes", ValueMappings: ValueMappings{UID: "uid", Activate: "active"}})
	require.NoError(t, err)

	active := make([]string, 0, len(result.Active))
	for _, row := range result.Active {
		active = append(active, row.UID)
	}
	require.ElementsMatch(t, []string{"acme", "initech"}, active)
	require.ElementsMatch(t, []string{"globex", "umbrella"}, result.InactiveUIDs,
		"the hub tells a deactivated row from a deleted one by these")
}
