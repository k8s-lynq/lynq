# Style: Brazilian Portuguese (`pt`, pt-BR)

## Who we sound like

A senior Brazilian platform engineer explaining something to a colleague: the way **Mercado Pago Developers** and **Nuvemshop** write docs, and the
better engineering blogs (**Nubank**, **iFood**). Short sentences, concrete verbs, no ceremony. Not a
certified translation of a 2005 manual.

## Register

- Address the reader as **você**, mostly omitted. Steps use the você imperative: *Insira*, *Aplique*,
  *Veja*, *Rode*. Never *tu*, *o usuário deve*, *vamos*, *nosso*, and no *por favor*.
- Verbs before nouns: *o Lynq aplica*, not *a aplicação é realizada pelo Lynq*.
- *Rodar* is as good as *executar*; *subir* a stack, *cair* (a pod), *travar* (a rollout) are normal.
  *Derrubar*, *quebrar* are fine. No slang beyond that, no diminutives, no exclamation marks.
- pt-BR only: *arquivo, tela, usuário, banco de dados, gerenciar*, gerund for what is happening now
  (*está rodando*). Never *ficheiro, ecrã, utilizador, a correr*.
- **O Lynq**, **o LynqHub**, **o Helm**, **o Argo CD** take the article in prose, not in labels.

## Headings, labels, buttons

- Sentence case: *Como funciona*, *Políticas de ciclo de vida*. No final period.
  Landing titles are one plain sentence, no slogan (*Escolha quais recursos manter na limpeza*).
- Step titles (walkthroughs, tutorials): imperative (*Crie uma sandbox*). Page titles: noun or *Como…*.
- Buttons, menus and `aria-label`: infinitive (*Copiar*, *Abrir busca*, *Pausar a ilustração*).
- Field, metric and table descriptions: a noun phrase (*Número de LynqNodes Ready em um hub*), never
  *X define…* / *Este campo é responsável por…*.
- **Quick Start**, **Playground**, **Changelog**, **Roadmap**, **Docs**, **Infrastructure as Data** stay.

## Punctuation, numbers

- Double quotes `"…"`. No em-dash the English lacks: use a comma, a colon or a new sentence.
- No comma between subject and verb, and none before *e* that joins two verbs of the same subject.
- Decimal comma in prose (*1,5*), but versions and code as they are. Units with a space: *30 s*, *5 min*.
- *Kubernetes 1.28+*, *a 1.2.0* (feminine: a versão). *a release*, *a stack*, *a label*, *a annotation*,
  *a branch*, *a tag*, *a flag*, *a view*, *a spec*, *a claim*, *a CLI*; *o cluster, o pod, o namespace, o deploy,
  o rollout, o template, o hook, o job, o timeout, o drift, o status, o apply, o webhook, o upgrade*.
- A condition or status name keeps its English form and capital: *fica Ready*, *está Degraded*.

## Terms

| English | Use | Never |
|---|---|---|
| row / active row | linha / linha ativa | registro, tupla, fileira |
| stack | stack (a) | pilha |
| template | template | modelo, gabarito |
| resource / child resource | recurso / recurso filho | |
| sync | sincronização, sincronizar | sync (noun), sincronismo |
| reconcile | reconciliar, reconciliação | conciliar, reconcile |
| apply | aplicar; *apply* (o) for one API write | aplicação (reads as "app") |
| re-apply / force-reapply | reaplicar / reaplicação forçada | |
| rollout / deploy / upgrade | rollout / deploy / upgrade (verb: atualizar) | implantação, lançamento |
| drift | drift | desvio, deriva |
| orphan(ed) | órfão, recurso órfão | orfanado |
| re-adopt | voltar a gerenciar; *volta a ser gerenciado* | readotar, readoção |
| retain | manter (value: `Retain`) | reter |
| owner / owner reference | dono / owner reference | proprietário |
| field manager | field manager | gerenciador de campos |
| conflict | conflito; *em conflito* | conflitante, conflitado |
| datasource | fonte de dados | datasource (prose), origem de dados |
| database | banco de dados, banco | base de dados |
| the Playground runs a SQLite table | o Playground leva uma tabela SQLite para o navegador | rodar uma tabela |
| tenant / customer | tenant (SaaS example only) / cliente | inquilino, locatário |
| node (a LynqNode) | LynqNode, always written in full | nó, nodo |
| Kubernetes node | node | nodo |
| hook / lifecycle hook | hook / hook de ciclo de vida | gancho |
| policy | política | diretiva |
| dependency / dependent | dependência / dependente | |
| readiness | readiness; better, the verb: *ficar Ready* | prontidão |
| ready | Ready (status); *pronto* (plain prose) | |
| degraded / failed | Degraded / com falha | degradado; falhado |
| condition (status.conditions) | condição / condições | condition in prose |
| generation (metadata.generation) | geração | generation in prose |
| finalizer, garbage collector | finalizer, garbage collector | finalizador, coletor de lixo |
| server-side apply | server-side apply | aplicação do lado do servidor |
| snapshot / capture (real output) | snapshot / captura, saída real | instantâneo |
| runbook / alert / metric / dashboard | runbook / alerta / métrica / dashboard | painel (for dashboard) |
| cluster, namespace, pod, operator, controller | unchanged | operador, controlador, espaço de nomes |
| label / annotation | label / annotation | etiqueta, anotação, rótulo |
| sign up | se cadastrar, cadastro | inscrever-se, registrar-se |
| workspace | workspace | espaço de trabalho |
| throttle / limit | limitar, controlar o ritmo | estrangular |
| slot (`maxSkew`) | vaga | slot, espaço |
| cleanup / clean up | limpeza / limpar | faxina |
| delete / remove / deactivate | excluir / remover / desativar | deletar |
| skip | pular | ignorar (means ignore) |
| time out / deadline | estourar o timeout / prazo | expirar (for a run) |
| provision | criar; *provisionar* only where it is the point | |
| engine (renderer) | motor | mecanismo, engenho |
| plain "you need to act" | alguém precisa agir | intervenção do operador |

## Before → after

| Sounds translated | Write |
|---|---|
| Novo cliente? Apenas adicione uma linha. | Cliente novo? Basta uma linha na tabela. |
| Um cliente se inscreve. O que configura a pilha dele? | O cliente se cadastrou. Quem sobe a stack dele? |
| O Lynq fornece a cada linha ativa em seu banco de dados sua própria stack do Kubernetes. | Cada linha ativa do seu banco ganha a própria stack no Kubernetes. |
| Soa familiar? | Já passou por isso? |
| Um recurso será considerado pronto quando… | O recurso fica Ready quando… |
| A exclusão da linha é realizada pelo usuário. | Você exclui a linha. |
| O Lynq vai estar reaplicando os recursos. (gerundismo) | O Lynq reaplica os recursos. |
| Os dados são lidos através de uma view. | O Lynq lê os dados de uma view. |
| O campo é utilizado para determinar quando o recurso deve ser criado. | Quando o recurso deve ser criado. |
| Aguarda pela prontidão dos recursos. | Espera tudo ficar pronto. |
| Cada LynqNode segura seu slot até que esteja pronto. | Cada LynqNode ocupa uma vaga até ficar Ready. |
| Uma mudança não aterrissa no cluster toda no mesmo momento. | A mudança não cai de uma vez no cluster. |
| Sem limite, a mudança supera o cluster. | Sem limite, o cluster não dá conta. |
| Uma falha ao ler recusa a admissão ao invés de admitir. | Se a leitura falha, nenhuma atualização é admitida. |
| Você pode facilmente configurar o seu… | Configure o… |
| Isto irá fazer com que o nó seja marcado como degradado. | O LynqNode fica Degraded. |
