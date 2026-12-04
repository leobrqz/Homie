# Design do Homie

A marca combina o símbolo de porta arqueada, a assinatura Homie e a fonte Instrument Sans. Use o símbolo isolado quando o nome já estiver visível ou o espaço comportar somente o ícone.

## Primeira tela

O Extrato prioriza o total pago, as entradas do período e a próxima conta. A primeira atividade deve aparecer sem rolar no viewport Android de referência de 390 × 844. As pendências da casa e a Agenda ficam próximas da atividade. Use a lista de Atividade para pesquisar e abrir registros por dia.

O Android usa Início, Registrar e Menu no rodapé. O Menu dá acesso aos outros módulos. O host usa navegação lateral, espaço para comparar colunas e detalhe junto da lista. As ações, os dados e os rótulos têm o mesmo significado nas duas plataformas.

## Fundamentos

| Elemento | Regra |
| --- | --- |
| Tipo | Instrument Sans, títulos de página em torno de 34 px no Android e 38 px no host. Texto de leitura de 15–16 px e metadados de 13–14 px. Use algarismos tabulares para valores comparáveis. |
| Cor | Tela `#f5f6f1`, superfície `#fff`, texto `#202720`, secundário `#556057`, verde `#243c2e` e folha `#dceba9`. Preserve contraste e use sinal, rótulo ou ícone junto à cor quando comunicar estado. |
| Espaço | Use incrementos de 4 px e múltiplos de 8 px para agrupar. Passe a ideia de sequência com espaço e divisórias neutras. Mantenha alvos de toque de pelo menos 44 px na barra do Android. |
| Ações | Coloque o verbo no controle, como Registrar, Ver conta e Limpar filtros. Use a cor de destaque para a ação principal. Mostre campos pertinentes ao tipo de lançamento. |
| Ajuda | Use tooltip quando o significado de um cálculo, termo ou ícone precisar de uma explicação breve. Abra por foco e ponteiro no host e por toque no Android. Esc fecha a ajuda. Rótulos, campos obrigatórios e instruções de recuperação ficam visíveis. |
| Estados | Preserve busca, período, filtros e posição ao voltar do detalhe. Devolva o foco à ação de origem. Mostre carregamento, vazio, erro com nova tentativa e confirmação com acesso ao registro. Preserve o rascunho em falhas recuperáveis. |

Os valores financeiros representam lançamentos da casa. Separe valores pagos, recebidos e em aberto. A compra pode atender a mais de um filtro e aparece uma vez na visão Tudo. Diferencie data da ocorrência e data de registro.

Confira a interface em tamanhos de celular e desktop, com teclado, toque, rótulos acessíveis, texto ampliado e PT-BR/inglês. Valide o APK somente em Android físico pareado.

[Issue de referência](https://github.com/leobrqz/Homie/issues/22)
