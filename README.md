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
    o 1º faz tantos pontos quanto o número de participantes. A equipe dona recebe o mesmo valor em CR.
  - GP por equipe: só as 4 primeiras pontuam (20, 15, 10 e 5 por carrinho do elenco, inclusive em
    manutenção) e a equipe recebe o mesmo valor em CR por carrinho que possui. Carrinhos sem equipe
    são sorteados entre as equipes e pontuam, mas não geram CR.
- **Investimento e manutenção:** 50 CR, o carrinho fica fora dos 2 GPs seguintes e volta com +10 de
  Eficiência. A equipe precisa manter 4 carrinhos disponíveis.
- **Classificação individual e de construtores**, caixa e transações das equipes.
- **Carga inicial** a partir de `prisma/seed-data.json`: os 33 carrinhos com atributos e Personalidade,
  as 6 equipes com 1.000 CR, a Ferrari histórica, o histórico da temporada anterior, as modalidades, os
  circuitos e os GPs planejados. Para transformar o banco atual na carga inicial, rode `npm run db:snapshot`.

Ainda não estão aqui: leilão, negociações entre equipes, Hall da Fama, API e servidor MCP para os
agentes.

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
| `src/server/` | Acesso ao banco e casos de uso (carrinhos, GPs, classificações) |
| `src/app/` | Telas (Next.js App Router) e ações de formulário |
| `prisma/` | Esquema do banco e carga inicial |

## Testes

```bash
npm test
npm run typecheck
```
