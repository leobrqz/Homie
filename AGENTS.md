# Instruções do repositório

## Documentação e escopo

- Registre neste `AGENTS.md` toda orientação do usuário sobre código, repositório, boas práticas e forma de trabalho.
- Mantenha `spec.md` como fonte de verdade do produto. Atualize a seção correspondente sempre que o usuário solicitar a inclusão, alteração ou remoção de um requisito.
- Todo arquivo `.md` descreve exclusivamente o estado vigente. Atualize os trechos afetados no lugar, retire o conteúdo substituído e mantenha o histórico de alterações no Git.
- Inicie a implementação do aplicativo somente com ordem explícita do usuário.

## Orquestração de código

- O agente principal é sempre o orquestrador em trabalhos de código. Cabe a ele definir o plano, os contratos entre módulos e os critérios de aceite, distribuir tarefas, acompanhar dependências e validar a entrega.
- Toda escrita ou alteração de código é responsabilidade exclusiva dos subagentes implementadores, incluindo configurações, scripts, migrações, testes e correções.
- Use subagentes nativos do Codex com o modelo Luna na implementação e na revisão. Mantenha no máximo quatro subagentes simultâneos, dentro da capacidade da sessão. Qualquer substituição do modelo exige autorização do usuário.
- Designe subagentes revisores distintos dos implementadores. A revisão deve examinar as alterações efetivas e verificar aderência à especificação, clareza, integridade dos dados, regressões e validação dos fluxos afetados.
- Confira a entrega integrada e os resultados das verificações pertinentes, como análise estática, compilação, testes e uso do aplicativo. Delegue a correção dos achados procedentes e verifique a resolução antes de concluir.

## Engenharia e interface

- Use React, Vite, Tailwind CSS e TypeScript em modo estrito. Organize o código por domínio e mantenha fronteiras claras entre interface, regras de negócio e persistência. Reutilize a lógica existente e escolha bibliotecas mantidas e adequadas ao problema.
- Use cadastros editáveis para as opções de domínio. Derive seletores, filtros e agrupamentos desses cadastros e mantenha vínculos por identificadores estáveis.
- Valide dados nas fronteiras e mantenha migrações versionadas. Preserve dados existentes, garanta consistência nas operações que afetam vários registros e trate reenvios e concorrência nos fluxos que possam duplicar efeitos.
- Trabalhe com diligência até concluir o escopo. Investigue falhas até a causa, implemente correções sustentáveis e rejeite gambiarras e validações superficiais.
- Mantenha a interface profissional, limpa e acessível, com a clareza do Linear como referência e identidade visual própria. Inclua textos e estados que apoiem a navegação, a decisão ou a execução de uma tarefa. Elimine ornamentos gratuitos, textos genéricos e mensagens de infraestrutura como `Servidor ligado`.
