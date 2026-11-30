# Especificação do OurHome

O OurHome é um aplicativo web para organizar uma casa compartilhada. Reúne o que falta, o que precisa ser feito, o que já foi feito, as compras, o estoque e as despesas em registros consultáveis por data e pessoa.

## Casa, pessoas e cadastros

- O aplicativo funciona localmente, sem contas de usuário, senhas, login, convites ou sessões autenticadas. Na configuração inicial, cadastre o nome da casa e o primeiro morador. Cadastre outros moradores nas configurações e escolha globalmente quem está realizando as ações; essa seleção define o ator sugerido nos formulários.
- Se a seleção local apontar para um morador arquivado ou inexistente, use o primeiro morador ativo e atualize a seleção. Toda gravação valida que o ator informado identifica um morador ativo da casa.
- Todo lançamento guarda quem o cadastrou e quando. Compras, faltas manuais, pagamentos, atividades e movimentos de estoque identificam também quem realizou a ação. Permita atribuir cada ação a qualquer morador ativo da casa.
- Guarde a data efetiva de compras, pagamentos, atividades e movimentos, com lançamento retroativo. Permita consultar a data da ocorrência e a data de cadastro de forma independente. A interface usa português do Brasil, valores em reais e fuso horário configurável para a casa.
- Pessoas, categorias, etiquetas, unidades, locais de estoque, lojas, meios de pagamento e instrumentos são cadastros editáveis. Ofereça sugestões opcionais, como categorias de alimentação, higiene e limpeza. Permita criar, renomear e arquivar opções preservando vínculos com registros existentes. Cadastros e dados pertencem à casa local. A API principal aceita somente conexões loopback; a exceção de acesso pelo Android usa listener HTTPS separado, desligado por padrão e protegido por token de dispositivo revogável.
- Permita criar e renomear campos adicionais em itens, compras, tarefas e contas. Use tipos como texto, número, data, seleção com opções editáveis e sim ou não. O tipo determina os filtros e agrupamentos disponíveis. Arquivar um campo preserva seus valores.

## Visão geral e avisos

- A visão geral mostra faltas e itens com saldo baixo, compras pendentes, tarefas abertas e contas próximas do vencimento ou atrasadas. Cada bloco abre a lista correspondente com os filtros aplicados. Ofereça registro rápido de uma falta, compra, tarefa ou atividade realizada.
- Uma agenda reúne tarefas e contas com prazo. A central de avisos abre o registro de origem e indica o motivo do aviso, com antecedência configurável para prazos e vencimentos.

## Estoque e reposição

- Cadastre itens do catálogo com nome e metadados editáveis. A categoria pode ser informada depois, inclusive no contexto da ação. Exija unidade de controle quando a ação precisar acompanhar quantidades e saldo; aceite frações e conversões por item, como um fardo com seis unidades, mantendo a quantidade original e o equivalente na unidade de controle.
- Permita adicionar à lista de compras um nome ou descrição livre sem criar primeiro um item de catálogo. No ponto de uso, o nome é o dado mínimo; solicite categoria opcionalmente e de forma contextual, e unidade somente quando a ação exigir acompanhamento de quantidade. Os demais metadados do catálogo permanecem opcionais e editáveis depois.
- Calcule o saldo por movimentos de entrada, consumo, perda e ajuste. Registre saldo inicial e contagens físicas como movimentos identificados. Cada movimento tem quantidade, data efetiva e pessoa responsável. Ajustes incluem motivo.
- Classifique itens como essenciais ou ocasionais. Para itens com estoque ativo, saldo zero sinaliza falta de um essencial. Nos ocasionais, o aviso de falta é opcional. Para qualquer item, configure separadamente o limite de estoque baixo, que gera aviso com saldo positivo menor ou igual ao limite.
- Mostre um aviso de saldo por item e encerre o aviso quando a condição se resolver. Priorize itens essenciais nas sugestões de reposição. Quando houver saldo-alvo acima do saldo atual, sugira a diferença. O usuário pode editar a quantidade e confirmar o envio à lista.
- Registre faltas manuais para itens do catálogo ou descrições avulsas, com data, pessoa e observação opcional. Identifique quem resolveu a falta e quando. Quando falta e alerta se referirem ao mesmo item, reúna as sinalizações e indique qualquer pendência de compra já aberta.

## Lista e registros de compra

- Adicione itens do catálogo ou descrições livres à lista. A pendência pode indicar quantidade, unidade, prioridade, observação e responsável. Permita revisar itens em conjunto, editar ou cancelar pendências e registrar compras parciais, com o restante em aberto.
- Registre compras diretas ou a partir da seleção na lista, com itens, quantidades, data efetiva e quem comprou. Loja, valor total, valores por item, detalhes de pagamento, observações e comprovante são opcionais. Permita criar a loja ou vincular um item ao catálogo durante o lançamento.
- A confirmação dá entrada no estoque dos itens vinculados com controle ativo e abate as quantidades das pendências vinculadas. Ofereça a resolução da falta manual associada ao confirmar a reposição.
- No detalhe do item, mostre compras relacionadas, última compra e evolução de preço por unidade quando os dados permitirem a comparação. Permita consultar por período, pessoa, categoria e loja.

## Tarefas e atividades realizadas

- Crie tarefas domésticas e pendências de serviço, como chamar um técnico. Inclua título, descrição, categoria, prioridade, prazo e responsável quando aplicável. Acompanhe os estados a fazer, em andamento, concluída e cancelada, com atraso indicado pelo prazo. O cancelamento é uma ação explícita e aceita motivo opcional; quando informado, o motivo fica no histórico.
- Programe rotinas recorrentes com periodicidade e início configuráveis. Gere uma ocorrência por período e permita reagendar, concluir ou dispensar cada ocorrência. O responsável pode variar por ocorrência.
- Concluir uma tarefa registra quem fez e em que data. Uma atividade avulsa, como uma faxina, também tem pessoa e data efetiva. Consulte ambas no mesmo histórico, com acesso à tarefa de origem quando houver. Reabrir uma tarefa atualiza a conclusão vinculada e preserva o registro da alteração.

## Contas, faturas e pagamentos

- Cada conta recorrente é criada pelo usuário, que define nome, categoria, periodicidade, início, vencimento, responsável e valor previsto opcional. Água, luz, internet e cartão são exemplos de cadastros possíveis. Permita despesas avulsas.
- Gere uma cobrança por conta e competência. Cada cobrança tem vencimento, valor previsto e valor cobrado preenchíveis de forma independente. Permita editar ou dispensar uma ocorrência e pausar a recorrência. Em meses mais curtos, ajuste o dia de vencimento para o último dia disponível.
- Uma cobrança aceita pagamentos parciais ou integrais, cada qual com data, valor, pessoa pagadora e comprovante opcional. Indique se está em aberto, parcialmente paga, quitada ou dispensada. Sinalize atraso para cobranças em aberto ou parciais após o vencimento. A quitação exige confirmar o valor devido e o pagamento correspondente.
- Em compras e contas, registre quem pagou, o meio e o instrumento quando aplicável. O catálogo, que pode incluir Pix, crédito, débito e dinheiro, define se o meio é direto ou por fatura. Identifique o cartão ou a conta por apelido e titular, com os quatro últimos dígitos do cartão como identificador opcional. Comprador, pagador e titular são papéis independentes.
- Vincule compras no crédito ou suas parcelas à fatura e à competência correspondentes. Mostre o total da fatura, o valor conciliado e a diferença a identificar. Permita discriminar encargos e gastos ainda sem lançamento associado.

## Histórico, filtros e relatórios

- Consulte compras, atividades, movimentos, faltas, pagamentos e eventos de auditoria em um histórico pesquisável. Exiba o motivo informado em eventos de auditoria e mantenha o campo ausente quando não houver motivo. Combine filtros por períodos de ocorrência e de cadastro, pessoa por papel, categoria, loja, meio, instrumento e situação, conforme o tipo de registro. Permita ordenar os resultados e abrir o detalhe de origem.
- Permita salvar, renomear e editar visões com filtros, ordem, colunas e agrupamentos. Seletores, legendas e agrupamentos usam os cadastros da casa. Registros arquivados permanecem consultáveis em contextos de histórico.
- Configure painéis com indicadores, gráficos e tabelas por período, métrica, filtros e agrupamentos compatíveis. Inclua evolução de preços, consumo por item, tarefas realizadas, gastos por categoria e comparação entre valores previstos e realizados. Cada agregado permite consultar os registros que o compõem.
- Compare compras pela data efetiva e contas pela competência na visão de gastos. Conte os gastos de cartão nos lançamentos de origem ou nos encargos e ajustes discriminados. Use o total da fatura para acompanhar a obrigação. O fluxo de caixa usa a data efetiva dos pagamentos diretos e dos pagamentos das faturas.
- Use o valor total informado da compra. Na ausência dele, some as linhas precificadas e indique quando a soma for parcial. Exiba `Sem valor informado` quando nenhum valor estiver preenchido e preserve zeros explícitos. Nos agrupamentos por item ou categoria, use os valores atribuídos e mostre a parcela sem rateio quando houver.
- Exporte em CSV as listagens e relatórios com os filtros aplicados.

## Consistência e experiência de uso

- Preserve os vínculos ao renomear ou arquivar cadastros. Registre autoria e data das correções e cancelamentos. Reflita essas operações no saldo, nas pendências e nos relatórios de forma consistente. Se uma correção deixar o saldo negativo, solicite conciliação com os movimentos que explicam a diferença.
- Confirmações com efeitos em estoque, lista e finanças aplicam todos os efeitos juntos e produzem um único resultado por lançamento mesmo em caso de reenvio. Use precisão de centavos para valores e precisão decimal para quantidades fracionárias. Registros e comprovantes ficam disponíveis no ambiente local da casa.
- Use uma interface sóbria, com identidade própria e referência à clareza visual do Linear. Priorize navegação previsível, densidade legível e ações frequentes bem posicionadas. Otimize lista de compras e registro rápido para celular. Garanta foco visível, uso por teclado, contraste e mensagens que orientem a próxima ação. Não exiba telas ou textos de login, credenciais, convites, contas de acesso ou perfis de autenticação.
- No desktop, a barra lateral ocupa a altura da janela e pode ser recolhida. Seus destinos permanecem identificáveis por tooltip ao passar o ponteiro ou receber foco. No modo compacto, a casa é indicada por iniciais com nome completo acessível; o avatar do morador abre um seletor acessível com nomes e opções. A barra pode rolar se a altura disponível não comportar navegação e controles; em uso normal, o conteúdo principal rola de forma independente. A navegação móvel mantém o menu responsivo existente.
- Ofereça suporte Android por meio de um APK universal instalável. O aplicativo Android acessa pela rede privada local ou Tailscale os mesmos dados autoritativos mantidos no PC; o PC e o servidor precisam estar ligados para usar o aplicativo. Não há nuvem nem login de morador. O seletor de moradores identifica somente a autoria das ações e não autentica pessoas. Os fluxos móveis devem ser utilizáveis por toque, incluindo consulta e registro rápido de itens, compras, tarefas e pagamentos.
- O acesso do Android à rede é online-only, sem base local autoritativa e sem fila de gravações: indisponibilidade do PC/servidor interrompe consultas e gravações, mostra estado offline e oferece nova tentativa. Erros de conexão ou autenticação nunca aparecem como sucesso e nunca deixam gravações pendentes em memória para envio posterior.
- O acesso móvel do PC fica desligado por padrão e pode ser ligado explicitamente para um endereço RFC1918 ou Tailscale (`100.64.0.0/10`) selecionado. O listener Android usa HTTPS, vincula-se somente ao IP escolhido, e o QR contém IPv4 literal na porta `3032`; o certificado é validado por impressão digital obtida no QR e a chave fica protegida por instalação no Android Keystore. O QR é temporário, de uso único e gerado na interface local do PC. Aparelhos pareados podem ser listados e revogados individualmente. A API do desktop e do assistente continua em loopback; CORS/Origin não substitui autenticação por token no listener móvel.
- O Android diferencia aparelho sem pareamento, descoberta sem resultados, PC/rede indisponível e token revogado/inválido. A tela de conexão inicia a descoberta automaticamente ao abrir o gate e oferece o botão Atualizar, com estados de busca, resultados, nenhum host e erro; cada resultado exibe nome e endereço e exige ação do usuário para continuar ao fluxo de QR. Um status global discreto informa quando o PC está offline. Credencial inválida permite apagar o vínculo local e iniciar novo pareamento por QR, sem login de morador. Seleção do morador é independente e identifica apenas o responsável pelas ações.
- Enquanto o aparelho estiver sem pareamento, offline ou com token revogado, o gate oferece Configurações do aplicativo em modo de recuperação limitado. Essa tela não monta nem expõe dados da casa; permite consultar e instalar atualizações do APK, iniciar novo pareamento por QR e voltar ao estado de conexão correto.

### Atualizações do APK Android

- O Android consulta releases estáveis do GitHub sem depender do pareamento ou do PC local. Configurações → Atualizações sempre oferece checagem manual; a checagem automática vem ativada e verifica na abertura do app e a cada 12 horas enquanto ele estiver em uso, com opção para desligá-la.
- Antes de oferecer uma atualização, o app valida release e manifesto, pacote `com.ourhome.household`, tag SemVer estável, `versionCode` crescente, SDK, ABIs, tamanho, SHA-256 do APK e certificados SHA-256 contra a instalação atual. O contrato do OurHome só aceita `maxSdk: null` enquanto o Android não oferecer uma leitura pública verificável desse limite no APK. APK de debug com certificado diferente recebe erro claro de incompatibilidade e não recebe oferta de instalação.
- O download começa somente por ação explícita, mostra progresso e pode ser cancelado. O arquivo fica em diretório privado; partes incompletas são apagadas, e a troca final só acontece após validar tamanho, checksum, pacote, versão, SDK, ABIs e certificados.
- Instalar abre o instalador do Android para revisão e confirmação humana. Se necessário, o app direciona o usuário à permissão do sistema para instalar aplicativos desta fonte; nenhuma instalação ocorre silenciosamente.

## Critérios de aceite essenciais

- O acesso Android pode usar Wi-Fi/Ethernet ou Tailscale: o PC lista e vincula o listener a um IPv4 RFC1918 ou Tailscale no bloco `100.64.0.0/10`, e o QR contém um IPv4 literal HTTPS na porta `3032`. Com listener ativo em RFC1918, a descoberta local UDP v1 na porta `3033` retorna apenas nome, endereço IPv4 RFC1918, porta e nonce correspondente; não atravessa Tailscale e não inicia conexão nem pareamento. A conectividade real depende da rota e das autorizações da tailnet; fora da rede local, use QR/endereço Tailscale.

- Registrar hoje uma compra feita em outro dia, sem valor e sem loja, preserva ambas as datas, identifica quem comprou e atualiza o saldo do item vinculado se seu estoque estiver ativo.
- Um essencial com estoque ativo e saldo zero aparece como prioridade de reposição. Um ocasional configurado para alertar com uma caixa aparece com estoque baixo ao chegar a uma caixa. Uma falta manual também pode ser registrada para um item avulso.
- O morador consegue adicionar à lista uma descrição livre sem criar um item de catálogo; quando precisar controlar saldo, consegue complementar os dados necessários ao estoque no contexto da ação.
- Uma compra parcial atualiza estoque e pendência na quantidade confirmada. Reenviar a confirmação gera um único lançamento.
- Uma tarefa recorrente pode ser concluída por outro morador em data informada. Uma atividade avulsa aparece no mesmo histórico com sua própria autoria e data.
- Uma conta recorrente aceita valores distintos por competência. Uma compra com cartão e a quitação da fatura aparecem nos respectivos relatórios sem duplicar o gasto.
- Renomear uma categoria atualiza sua exibição nos filtros e gráficos e preserva as relações com os lançamentos.
- O APK universal instalado no Android consulta e altera os mesmos dados autoritativos do PC pela rede privada local ou Tailscale enquanto PC e servidor estão ligados; não exige nuvem nem login de morador, e o seletor de moradores serve apenas para atribuir autoria. Os fluxos principais são utilizáveis em tela de toque.
- Com o PC desligado ou fora da rede, o Android informa que está offline, não aparenta salvar alterações e não mantém gravações para envio posterior. Com um token revogado, informa que o aparelho precisa ser pareado novamente; a revogação no PC bloqueia novas chamadas desse dispositivo sem afetar outros.
- Uma chamada sem token válido no listener móvel é negada, requisição de pareamento só troca um QR temporário uma vez, pin TLS divergente falha fechado, e requests repetidos acima dos limites são limitados. A API loopback continua disponível ao assistente mesmo quando o listener móvel está desligado.
