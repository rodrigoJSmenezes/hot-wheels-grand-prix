# Hot Wheels Grand Prix

App de gestão do campeonato Hot Wheels Grand Prix: carrinhos Hot Wheels físicos disputam GPs de
várias modalidades, seis escuderias de F1 são geridas por agentes de IA, e o organizador lança os
resultados no app.

O briefing completo (regras, entidades, telas e pontos em aberto) está no documento do projeto.

## O que esta primeira versão faz

- **Cadastro de carrinhos** com os atributos: nome, cor, idade, equipe atual, última restauração,
  Eficiência, preço inicial, valor atual e Personalidade (texto livre que os agentes usam para avaliar a
  compatibilidade com a escuderia). Toda mudança de atributo fica no histórico do carrinho.
- **Cadastro de GPs, modalidades e circuitos.** O calendário não é fixo; cada GP tem uma modalidade
  individual (corrida, salto em distância...) ou por equipe (football) e, opcionalmente, um circuito.
  Uma modalidade só pode ser editada ou excluída enquanto nenhum GP dela tiver resultado lançado.
- **Lançamento de resultados**, com correção posterior:
  - GP individual: 10 pontos para o 1º, caindo 1 por posição até o 10º. Com menos de 10 carrinhos,
    o 1º faz tantos pontos quanto o número de participantes. A equipe dona recebe 5 vezes os pontos em CR
    (50 CR para o 1º, caindo 5 por posição; com 8 carrinhos, 40, 35...).
  - GP por equipe: só as 4 primeiras pontuam (20, 15, 10 e 5 por carrinho do elenco, inclusive em
    manutenção) e a equipe recebe o mesmo valor em CR por carrinho que possui. Carrinhos sem equipe
    são sorteados entre as equipes e pontuam, mas não geram CR.
- **Investimento e manutenção:** 50 CR, o carrinho fica fora dos 2 GPs seguintes e volta com +10 de
  Eficiência. A equipe precisa manter 4 carrinhos disponíveis.
- **Wildcard:** um único carrinho sem equipe por temporada, sorteado em segredo ao fim do primeiro leilão (ou
  escolhido na tela **Realizador**). Na primeira manutenção de uma escuderia na temporada, ele vai junto, de
  graça, e passa a aparecer como "Wildcard" nas telas. Ele acumula os CR que ganha e, com 50 CR, o Realizador
  pode mandá-lo de novo. A manutenção dele dura até o Realizador encerrar. Até o fim da temporada, não vai a
  leilão nem entra numa escuderia.
- **Classificação individual e de construtores**, caixa e transações das equipes.
- **Carga inicial** a partir de `prisma/seed-data.json`: os 33 carrinhos com atributos e Personalidade,
  as 6 equipes com 1.000 CR, a Ferrari histórica, o histórico da temporada anterior, as modalidades, os
  circuitos e os GPs planejados. Para transformar o banco atual na carga inicial, rode `npm run db:snapshot`.

Ainda não estão aqui: Hall da Fama, API e servidor MCP para os agentes.

## Leilão com agentes de IA

Na tela **Leilão**, o organizador dispara o leilão (o evento que cria os lotes) e abre os lotes um por vez,
do carrinho mais caro ao mais barato. Ao abrir um lote, o agente de cada escuderia envia seu lance fechado:
uma oferta ou uma abstenção. O app confere cada lance contra as regras, pede um novo quando o lance é
inválido, apura o vencedor, faz o desempate por votação dos agentes fora do empate e espera a confirmação
do organizador para transferir o carrinho e debitar o caixa.

Todos os agentes usam o mesmo template (`src/agents/template.ts`): as regras do leilão são iguais para
todos, e só mudam o nome da escuderia, o nome do agente e a personalidade, editáveis na tela **Equipes**.
Sem personalidade própria, a escuderia usa a do agente genérico.

## Janela de transferências

Na tela **Mercado**, o organizador abre a janela depois do 3.º, 6.º, 9.º... GP concluído. Só carrinhos de
escuderias participam. Cada janela tem até 3 ciclos. Em cada ciclo, o organizador dispara a rodada de
propostas (cada agente faz até 2: venda, compra ou troca com outra escuderia) e depois a rodada de respostas.
A escuderia que recebe a proposta decide pela própria personalidade, e o aceite conclui a operação na hora,
sem confirmação do organizador. O app recusa propostas que quebrem as regras (elenco de 4 a 6, ao menos 4
disponíveis, caixa, múltiplos de 5 CR, carro de F1 fora do mercado) e confere tudo de novo no momento do
aceite.

## Chat com as Escuderias e Quadro de Observações

Na aba **Realizador**, cada escuderia (inclusive a que só estreia na próxima temporada) tem um chat privado com
o Realizador. O botão **Ouvir as Escuderias** pede a cada agente os carrinhos observados, a Química, perguntas e,
se quiser, uma troca de informações ou uma negociação fora de hora. Depois de cada notícia divulgada, elas também
perguntam, mas não negociam. O que se fala no chat entra em toda decisão da escuderia, e o app não conta quem é
o Wildcard.

- **Perguntas:** uma por notícia divulgada na temporada, mais uma. As não usadas acumulam. Podem ser ao
  Realizador ou, em entrevista, a um carrinho; conferir depois o que o carrinho disse não gasta pergunta.
- **Permissão:** pergunta sobre planos, caixa ou estratégia de outra escuderia só pode ser respondida depois que
  ela disser o que pode ser contado.
- **Troca de informações:** o Realizador leva a proposta; com o aceite, as duas informações são entregues juntas.
- **Coletiva:** chat em grupo, lido e respondido por todas.
- **Quadro de Observações** (tela pública **Quadro**): até 3 carrinhos por escuderia e as negociações fora de hora
  concluídas. O interesse e o motivo podem ser blefe; só o Realizador vê o motivo real, no chat da escuderia.
- **Negociação fora de hora:** 1 proposta por escuderia a cada "Ouvir", com as regras de elenco e caixa da janela.
  Não acontece com leilão ou janela abertos.
- **Química** (0 a 10, por carrinho) e **Confiança** nos conselhos do Realizador (começa em 5, revista após cada GP).

Quem já tem um banco precisa criar as tabelas novas com `npm run db:push`, depois de copiar o arquivo do banco.

## Motores dos agentes

Os agentes rodam na API do Claude (modelo `claude-opus-5-5`, com o fallback do servidor ligado para o caso
de o modelo recusar um pedido). Para autenticar, rode `ant auth login` uma vez nesta máquina, ou defina
`ANTHROPIC_API_KEY` no `.env`. Variáveis opcionais no `.env`:

| Variável | Uso |
| --- | --- |
| `AGENTES_MODO=claude-code` | Usa o Claude Code instalado na máquina (`claude -p`), com o login da sua assinatura, sem chave da API. |
| `AGENTES_CLAUDE_CMD` | Caminho do executável do Claude Code, se `claude` não estiver no PATH. |
| `AGENTES_MODO=simulado` | Agentes sem IA, com uma heurística simples. Bom para testar o fluxo sem custo. |
| `AGENTES_MODELO` | Outro modelo do Claude (padrão `claude-opus-5-5` na API; no Claude Code, o padrão do CLI). |
| `AGENTES_ESFORCO` | `low`, `medium` (padrão), `high`, `xhigh` ou `max`. |

## Como rodar

Requer Node.js 20 ou mais recente.

```bash
npm install
cp .env.example .env
npm run setup   # cria o banco SQLite e carrega os dados iniciais
npm run dev     # abre em http://localhost:3000
```

## Estrutura

| Pasta | Conteúdo |
| --- | --- |
| `src/domain/rules.ts` | Motor de regras puro (pontos, prêmios, sorteio, manutenção), com testes |
| `src/domain/auction.ts` | Regras puras do leilão (lances, obrigações, apuração, desempate), com testes |
| `src/domain/transfers.ts` | Regras puras da janela de transferências, com testes |
| `src/domain/wildcard.ts` | Regras puras do Wildcard, com testes |
| `src/domain/chat.ts` | Regras puras do chat e do Quadro, com testes |
| `src/agents/` | Template genérico do agente, motor Claude e motor simulado |
| `src/server/` | Acesso ao banco e casos de uso (carrinhos, GPs, classificações) |
| `src/app/` | Telas (Next.js App Router) e ações de formulário |
| `prisma/` | Esquema do banco e carga inicial |

## Testes

```bash
npm test
npm run typecheck
```
