# Try Lynq in your browser (/docs/try)

There are two ways to try Lynq without installing anything:

- **[Playground](/playground)**: runs on this site, with no cluster to start. It is a guided scenario with SQL and kubectl against a simulated table and cluster, and Lynq's own engine renders every object. Use it to see how rows, LynqForms and LynqNodes relate, and what a template error looks like. [What is real and what is simulated](/blog/introducing-the-playground#what-is-real-and-what-is-simulated) lists where it differs from a cluster.
- **Killercoda**: a real single-node Kubernetes cluster in your browser, running the actual operator. It takes about a minute to start, and each step gives you the commands. Use it to see real pods, events and timing. The cluster is thrown away when you close the tab.

<figure className="not-prose my-6">
  <img src="/captures/playground-light.png" alt="The Lynq Playground. On the left, a customers table in which acme and gamma are active and beta is not. On the right, the simulated cluster with a LynqNode, Deployment, Service and Pod for acme and for gamma." width={1440} height={900} loading="lazy" className="w-full rounded-lg border border-fd-border dark:hidden" />
  <img src="/captures/playground-dark.png" alt="The Lynq Playground. On the left, a customers table in which acme and gamma are active and beta is not. On the right, the simulated cluster with a LynqNode, Deployment, Service and Pod for acme and for gamma." width={1440} height={900} loading="lazy" className="hidden w-full rounded-lg border border-fd-border dark:block" />
  <figcaption className="mt-2 text-sm text-fd-muted-foreground">The Playground</figcaption>
</figure>

<Cards>
<Card title="Quick Start (about 10 minutes)" href="https://killercoda.com/lynq-operator/course/killercoda/lynq-quickstart" description="Install Lynq, connect a MySQL table, apply a LynqForm, then add and deactivate rows and watch the resources follow." />

<Card title="Adopt existing resources" href="https://killercoda.com/lynq-operator/course/killercoda/lynq-existing-resources" description="Take over Deployments that already exist with conflictPolicy: Force, then drive them from the database." />

<Card title="Upgrade 1.2.1 to 1.3.0 and stop using cert-manager" href="https://killercoda.com/lynq-operator/course/killercoda/lynq-upgrade-cert-manager" description="Upgrade a running Lynq that uses cert-manager, move it to its own certificate and remove cert-manager while writes and tenant apps keep going." />
</Cards>

## What does the Quick Start scenario cover? [#what-does-the-quick-start-scenario-cover]

1. **Check the cluster** and create the namespaces.
2. **Deploy Lynq Operator.**
3. **Set up a MySQL database** with sample rows.
4. **Create a LynqHub** that reads the table.
5. **Create a LynqForm**: the resources to create for each row.
6. **Test the node lifecycle**: insert, deactivate and update rows, and watch LynqNodes and their resources change.

## What does the adoption scenario cover? [#what-does-the-adoption-scenario-cover]

It starts with resources that already exist in the cluster, creates a LynqHub and a LynqForm that
match them, and uses `conflictPolicy: Force` so Lynq takes ownership instead of stopping with a
conflict. Then it changes rows and shows that the existing resources follow. Read
[Conflict policy](/docs/concepts/policies) before using `Force` on a real cluster.

## What does the upgrade scenario cover? [#what-does-the-upgrade-scenario-cover]

It installs Lynq 1.2.1 with cert-manager and two tenant apps, and writes to a LynqHub once a
second. Then it upgrades to 1.3.0, moves to the operator's own certificate with
`certManager.enabled=false` and removes cert-manager. At the end it checks that no write failed on
a certificate and that the tenant pods never restarted. It follows
[Upgrading from 1.2.1 to 1.3.0](/docs/upgrade#upgrading-from-121-to-130), which also covers Argo
CD and Kustomize.

## What does this not show? [#what-does-this-not-show]

- Performance or scale: the cluster is one small node.
- Your own database: the scenario uses its own MySQL. [Install Lynq](/docs/install) on your
  cluster to connect yours.
- The Lynq Dashboard.

## Next [#next]

Run the same flow on your machine with the [Quick Start](/docs/quickstart).