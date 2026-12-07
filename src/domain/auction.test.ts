import { describe, expect, it } from "vitest";
import {
  auctionOrder,
  bidObligation,
  lotStartPrice,
  minimumBid,
  resolveLot,
  resolveTieVotes,
  teamsBelowMinimum,
  tieVoters,
  validateBid,
  type BidderState,
} from "./auction";

const team = (over: Partial<BidderState> = {}): BidderState => ({
  teamId: 1,
  cash: 1000,
  squadSize: 4,
  abstainedLastLot: false,
  ...over,
});

describe("preço e ordem dos lotes", () => {
  it("usa o último valor negociado e, sem ele, o preço inicial", () => {
    expect(lotStartPrice({ currentValue: 120, initialPrice: 80 })).toBe(120);
    expect(lotStartPrice({ currentValue: 0, initialPrice: 80 })).toBe(80);
  });

  it("arredonda a oferta mínima para o múltiplo de 5", () => {
    expect(minimumBid(80)).toBe(80);
    expect(minimumBid(82)).toBe(85);
  });

  it("ordena do mais caro ao mais barato", () => {
    const order = auctionOrder([
      { name: "B", startPrice: 50 },
      { name: "A", startPrice: 200 },
      { name: "C", startPrice: 50 },
    ]);
    expect(order.map((c) => c.name)).toEqual(["A", "B", "C"]);
  });
});

describe("obrigação de lance", () => {
  it("isenta elenco cheio e equipe sem caixa", () => {
    expect(bidObligation(team({ squadSize: 6 }), 50).kind).toBe("ISENTA");
    expect(bidObligation(team({ cash: 40 }), 50).kind).toBe("ISENTA");
  });

  it("obriga quem está abaixo do mínimo, mesmo sozinho no leilão", () => {
    expect(bidObligation(team({ squadSize: 2 }), 50).kind).toBe("OBRIGADA");
  });

  it("obriga quem se absteve no lote anterior", () => {
    expect(bidObligation(team({ abstainedLastLot: true }), 50).kind).toBe("OBRIGADA");
  });

  it("deixa livre quem tem elenco mínimo e ofertou no lote anterior", () => {
    expect(bidObligation(team(), 50).kind).toBe("LIVRE");
  });
});

describe("validateBid", () => {
  it("aceita oferta no preço inicial, múltipla de 5 e dentro do caixa", () => {
    expect(validateBid(50, team(), 50)).toEqual([]);
  });

  it("recusa oferta abaixo do preço, fora do múltiplo de 5 ou acima do caixa", () => {
    expect(validateBid(45, team(), 50)).toHaveLength(1);
    expect(validateBid(52, team(), 50)).toHaveLength(1);
    expect(validateBid(1005, team(), 50)).toHaveLength(1);
  });

  it("recusa abstenção obrigatória e aceita a livre", () => {
    expect(validateBid(null, team({ abstainedLastLot: true }), 50)).toHaveLength(1);
    expect(validateBid(null, team(), 50)).toEqual([]);
  });

  it("recusa oferta de equipe com elenco cheio", () => {
    expect(validateBid(50, team({ squadSize: 6 }), 50)).toHaveLength(1);
  });
});

describe("apuração", () => {
  it("sem ofertas, o lote fica sem venda", () => {
    expect(resolveLot([{ teamId: 1, amount: null }])).toEqual({ kind: "SEM_VENDA" });
  });

  it("maior oferta vence e paga o próprio lance", () => {
    expect(
      resolveLot([
        { teamId: 1, amount: 60 },
        { teamId: 2, amount: 75 },
        { teamId: 3, amount: null },
      ]),
    ).toEqual({ kind: "VENCEDOR", teamId: 2, price: 75 });
  });

  it("ofertas iguais no topo vão para o desempate", () => {
    expect(
      resolveLot([
        { teamId: 1, amount: 75 },
        { teamId: 2, amount: 75 },
        { teamId: 3, amount: 60 },
      ]),
    ).toEqual({ kind: "EMPATE", teamIds: [1, 2], price: 75 });
  });

  it("no desempate votam as equipes fora do empate", () => {
    expect(tieVoters([1, 2, 3, 4], [1, 2])).toEqual([3, 4]);
  });

  it("maioria dos votos decide; empate na votação vai ao organizador", () => {
    expect(resolveTieVotes([{ choiceTeamId: 2 }, { choiceTeamId: 2 }, { choiceTeamId: 1 }], [1, 2])).toEqual({
      kind: "VENCEDOR",
      teamId: 2,
    });
    expect(resolveTieVotes([{ choiceTeamId: 2 }, { choiceTeamId: 1 }], [1, 2])).toEqual({
      kind: "ORGANIZADOR",
      teamIds: [1, 2],
    });
    expect(resolveTieVotes([], [1, 2]).kind).toBe("ORGANIZADOR");
  });

  it("aponta equipes abaixo do mínimo para o re-leilão", () => {
    expect(teamsBelowMinimum([{ teamId: 1, squadSize: 3 }, { teamId: 2, squadSize: 4 }])).toEqual([1]);
  });
});
