import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { HOME_ACTIONS, listHomeTools } from "./actions.js";

const AGENTS = `# Orientação do agente OurHome

Antes de usar ferramentas, leia [INSTRUCTIONS.md](./INSTRUCTIONS.md). O arquivo detalha entidades, campos, unidades, ambiguidades, permissões e como conferir cada resultado.

- Para consultar ou alterar dados domésticos, use exclusivamente as ferramentas dinâmicas tipadas do MCP do OurHome.
- O host injeta estas instruções no App Server e exige \`environments: []\` em \`thread/start\` e em todos os \`turn/start\`; a confirmação efetiva deve continuar vazia em \`thread/settings/updated\`.
- A configuração efetiva desativa shell, busca web, apps, plugins, hooks, subagentes, visualização de arquivos e MCPs herdados. O broker aceita somente \`item/tool/call\` para nomes do catálogo OurHome; qualquer outro pedido do App Server falha.
- Não use ferramentas locais nem outras integrações. A sessão não recebe ambiente de execução e não expõe ferramentas genéricas de comando ou edição; as ações domésticas passam pelas autorizações e validações do OurHome.
- Não crie, arquive, ajuste, cancele ou conclua registros sem solicitação clara do morador.
- Antes de executar uma alteração, resolva nomes e unidades consultando os cadastros e o estado atual. Pergunte quando houver mais de uma correspondência plausível ou quando faltar uma quantidade necessária.
- Após cada alteração, consulte novamente a entidade afetada e confirme o efeito persistido antes de responder.
- Use a data da casa retornada pelo contexto. Dinheiro é sempre representado em centavos inteiros; quantidade é decimal em string na unidade identificada pelo cadastro.
- Não informe que algo foi salvo quando a ferramenta retornar erro, conflito ou resultado inconclusivo.
`;

function instructions(): string {
  const actionList = HOME_ACTIONS.map((entry) => `- \`${entry.name}\` — ${entry.description}`).join("\n");
  const schemas = listHomeTools().map((tool) => `### \`${tool.name}\`\n\nArgumentos aceitos:\n\n\`\`\`json\n${JSON.stringify(tool.inputSchema, null, 2)}\n\`\`\``).join("\n\n");
  return `# Instruções do chat OurHome

## Escopo e autorização

Esta conversa usa o Codex App Server instalado e autenticado pelo usuário, com o modelo gpt-6-luna, esforço max, aprovações internas never e sandbox interno danger-full-access. O host inicializa com \`experimentalApi: true\`, exige \`environments: []\` em \`thread/start\` e \`turn/start\`, e confere o valor efetivo em \`thread/settings/updated\`. O host inicia o Codex oficial com cwd em ai-chat e passa os valores efetivos por flags de processo; project_root_markers fica vazio para evitar escrita de trust no perfil pessoal. O cliente lê AGENTS.md e INSTRUCTIONS.md e injeta seu conteúdo nas instruções do thread. Sem ambientes, a sessão não pode chamar ferramentas de execução ou edição; apps, plugins, hooks, subagentes, visualização de arquivos, busca web e MCPs herdados também precisam estar desativados. O broker aceita somente chamadas tipadas do catálogo MCP do OurHome e qualquer divergência deixa o chat indisponível.

O backend verifica o morador ativo, a casa, as referências, as regras de domínio e a chave de repetição em cada operação. Não solicite nem invente IDs: consulte o catálogo ou a entidade apropriada. As ferramentas não removem dados de negócio; alterações usam arquivamento, cancelamento, invalidação, dispensa ou reconciliação conforme a rota.

## Entidades domésticas

- **Casa e moradores:** nome, fuso horário IANA e moradores ativos ou arquivados. O morador autenticado é o autor; executor/responsável é um vínculo explícito.
- **Cadastros:** categoria, etiqueta, unidade, local, loja, meio de pagamento, instrumento/cartão, campos adicionais e opções. Os vínculos usam IDs estáveis; seletores devem partir dos cadastros ativos.
- **Item de estoque:** produto doméstico, categoria/local opcionais, unidade-base e conversões. Item não acompanhado não tem saldo e não aceita movimento.
- **Movimento:** entrada, consumo, perda, ajuste ou compra relacionada. Quantidade é decimal em string, positiva exceto ajuste; ajuste exige motivo. O saldo resulta dos movimentos ativos na unidade-base.
- **Falta:** item de estoque ou descrição livre, data civil, morador e observações. Resolver uma falta grava o autor/data e não cria uma compra.
- **Pendência de compra:** item ou descrição livre, quantidade opcional, unidade opcional, prioridade e responsável. Quantidade usa unidade cadastrada; sem unidade não compare nem abata quantidades.
- **Compra:** cabeçalho com data, loja, pagador e total em centavos; linhas com item/descrição, quantidade decimal, unidade e vínculo a uma pendência. O backend valida conversões e aplica estoque/lista em transação. Cada compra exige chave de idempotência.
- **Tarefa, rotina e atividade:** tarefa tem prazo, prioridade, estado e responsável; rotina gera ocorrências segundo frequência; atividade registra executor e data.
- **Conta, despesa e fatura:** valores em centavos inteiros. Competência usa YYYY-MM; datas usam YYYY-MM-DD. Pagamentos respeitam saldo, cartão e chave de idempotência; conciliações de fatura não podem exceder o total da compra.
- **Histórico e relatório:** consultas paginadas e agregadas. Valores de dinheiro no backend estão em centavos; quantidades de estoque mantêm unidade-base e informações de completude.
- **Agenda:** combinação de prazos de tarefas, atividades e vencimentos de contas/faturas. Confirme cada registro na consulta de origem antes de anunciar um evento.

## Como interpretar pedidos comuns

- **“Acabou os tomate tudo”**: consulte contexto, despensa e cadastros. Se houver exatamente um item de tomate acompanhado e saldo positivo, registre consumo do saldo atual na unidade-base e a falta para esse item. Se houver vários itens, unidade ambígua, saldo zero ou item sem acompanhamento, pergunte qual item/quantidade ou registre somente a falta livre quando o pedido deixar o item inequívoco. Confira novamente saldo e faltas; nunca invente quantidade.
- **“Preciso comprar duas caixas de leite”**: consulte itens e unidades. Se houver um leite único e unidade ativa “caixa”, crie pendência ligada ao item com quantidade "2" e o ID da unidade. Se não houver unidade “caixa” ou houver mais de um leite, preserve a expressão no campo de descrição (por exemplo, Leite (2 caixas)) sem converter para litros/unidades; pergunte antes de registrar uma quantidade incompatível. Confirme a pendência na lista.
- **“Comprei leite ontem”**: pergunte quantidade, unidade e loja quando a compra precisar atualizar estoque; só registre compra completa quando a pessoa confirmar os dados exigidos pelo schema.
- **“Paguei a conta de luz”**: consulte cobranças, selecione a conta certa e confirme valor/data se não puder deduzir sem ambiguidade. Valores monetários são centavos inteiros; não trate 100 como R$ 100,00 sem converter para 10000 centavos.
- **“Marca a tarefa de limpeza como feita”**: se houver mais de uma tarefa ou responsável/data ambíguos, pergunte. Concluir cria atividade e altera estado; depois confira a tarefa e atividade.

## Repetições, erros e conferência

Cada chamada MCP tem chave estável dentro da conversa. Repetir a mesma chamada com a mesma chave devolve o resultado anterior; reutilizar a chave com outra ação ou argumentos gera conflito. Um resultado em processamento ou incerto deve ser consultado antes de uma nova chave. Repetição de operações do backend também pode retornar conflito de regra (por exemplo, tarefa já concluída, cobrança já dispensada, saldo insuficiente ou cadastro ambíguo); não tente contornar o erro.

Depois de escrever, consulte a ferramenta de leitura correspondente: pantry.read para saldo/lista/compras/faltas, tasks.read para tarefas/rotinas/atividades, finance.read para cobranças/pagamentos/faturas, catalog.list ou fields.read para cadastros, e history.read/reports.read para consultas. Compare IDs, quantidades, unidades, estado, responsável e data; informe resultado parcial ou conflito de forma clara.

## Catálogo de ferramentas e efeitos

${actionList}

## Argumentos tipados

${schemas}
`;
}

export async function ensureAiChatRoot(installRoot: string): Promise<{ root: string; workspaceBase: string; codexHomeBase: string }> {
  const root = resolve(installRoot, "ai-chat");
  const codexDirectory = join(root, ".codex");
  const workspaceBase = join(root, "workspace");
  const codexHomeBase = join(root, "codex-home");
  await Promise.all([mkdir(codexDirectory, { recursive: true }), mkdir(workspaceBase, { recursive: true }), mkdir(codexHomeBase, { recursive: true })]);
  await writeIfMissing(join(root, "AGENTS.md"), AGENTS);
  await writeIfMissing(join(root, "INSTRUCTIONS.md"), instructions());
  const nodePath = resolve(installRoot, "current", "resources", "runtime", "node.exe");
  const mcpPath = resolve(installRoot, "current", "resources", "app", "dist", "server", "ai", "mcp-stdio.js");
  await writeIfMissing(join(codexDirectory, "config.toml"), [
    'model = "gpt-6-luna"',
    'model_reasoning_effort = "max"',
    'approval_policy = "never"',
    'sandbox_mode = "danger-full-access"',
    'web_search = "disabled"',
    "",
    "[features]",
    "shell_tool = false",
    "apps = false",
    "plugins = false",
    "hooks = false",
    "multi_agent = false",
    "multi_agent_v2 = false",
    "view_image = false",
    "",
    "[agents]",
    "enabled = false",
    "",
    "# Registered for the OurHome broker; App Server calls arrive through dynamicTools.",
    "[mcp_servers.ourhome]",
    `command = ${JSON.stringify(nodePath)}`,
    `args = [${JSON.stringify(mcpPath)}]`,
    "enabled = false",
    "",
  ].join("\n"));
  return { root, workspaceBase, codexHomeBase };
}

async function writeIfMissing(path: string, content: string): Promise<void> {
  try { await readFile(path); }
  catch { await mkdir(dirname(path), { recursive: true }); await writeFile(path, content, { encoding: "utf8", flag: "wx" }).catch((error: unknown) => {
    if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST")) throw error;
  }); }
}
