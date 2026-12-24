import { describe, expect, it } from "bun:test";
import { computeFriendTotals, computeGroupBalances, netPositionAfter, simplifyDebts } from '../ledger';
import { ALICE_ID, BOB_ID, ME_ID, makeExpense, makeSettlement } from '@/lib/paisa/test/fixtures';

const expenses = [makeExpense('e1', ME_ID, 30000, [ME_ID, ALICE_ID, BOB_ID])];

describe('computeGroupBalances', () => {
  it('makes each participant owe the payer', () => {
    const { pairwise, net } = computeGroupBalances(expenses, []);
    expect(pairwise).toEqual([
      { fromPersonId: ALICE_ID, toPersonId: ME_ID, amountPaise: 10000 },
      { fromPersonId: BOB_ID, toPersonId: ME_ID, amountPaise: 10000 },
    ]);
    expect(net).toEqual({ [ME_ID]: 20000, [ALICE_ID]: -10000, [BOB_ID]: -10000 });
  });

  it('ignores soft-deleted expenses and settlements', () => {
    const deleted = makeExpense('e2', ALICE_ID, 5000, [ME_ID], { deletedAt: '2026-12-12T00:00:00.000Z' });
    const gone = makeSettlement({ id: 's9', deletedAt: '2026-12-12T00:00:00.000Z' });
    const { net } = computeGroupBalances([...expenses, deleted], [gone]);
    expect(net).toEqual({ [ME_ID]: 20000, [ALICE_ID]: -10000, [BOB_ID]: -10000 });
  });

  it('nets opposite directions between two people', () => {
    const a = [makeExpense('e3', ME_ID, 1000, [ME_ID, ALICE_ID])];
    const b = [makeExpense('e4', ALICE_ID, 4000, [ME_ID, ALICE_ID])];
    const { pairwise } = computeGroupBalances([...a, ...b], []);
    expect(pairwise).toEqual([{ fromPersonId: ME_ID, toPersonId: ALICE_ID, amountPaise: 1500 }]);
  });

  it('applies a payment against the debt', () => {
    const { pairwise, net } = computeGroupBalances(expenses, [makeSettlement({ amountPaise: 10000 })]);
    expect(pairwise).toEqual([{ fromPersonId: BOB_ID, toPersonId: ME_ID, amountPaise: 10000 }]);
    expect(net[ALICE_ID]).toBe(0);
  });

  it('nets opposite payments to nothing', () => {
    const { pairwise } = computeGroupBalances([], [
      makeSettlement({ id: 's1', fromPersonId: ALICE_ID, toPersonId: BOB_ID, amountPaise: 500 }),
      makeSettlement({ id: 's2', fromPersonId: BOB_ID, toPersonId: ALICE_ID, amountPaise: 500 }),
    ]);
    expect(pairwise).toEqual([]);
  });

  it('keeps the sum of net positions at exactly zero', () => {
    let seed = 7;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const people = [ME_ID, ALICE_ID, BOB_ID];
    const history: ReturnType<typeof makeExpense>[] = [];
    for (let i = 0; i < 150; i++) {
      const payer = people[random(3)] ?? ME_ID;
      const count = 1 + random(3);
      const participants = [...people].sort(() => random(3) - 1).slice(0, count);
      history.push(makeExpense(`r${i}`, payer, 1 + random(500000), participants));
    }
    const { net } = computeGroupBalances(history, [makeSettlement({ amountPaise: 777 })]);
    const total = Object.values(net).reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });
});

describe('simplifyDebts', () => {
  it('settles three people in two transfers', () => {
    expect(simplifyDebts({ [ME_ID]: 4000, [ALICE_ID]: -3000, [BOB_ID]: -1000 })).toEqual([
      { fromPersonId: ALICE_ID, toPersonId: ME_ID, amountPaise: 3000 },
      { fromPersonId: BOB_ID, toPersonId: ME_ID, amountPaise: 1000 },
    ]);
  });

  it('pairs the largest debtor with the largest creditor when they are not on the same side', () => {
    expect(simplifyDebts({ a: 500, b: -700, c: 200 })).toEqual([
      { fromPersonId: 'b', toPersonId: 'a', amountPaise: 500 },
      { fromPersonId: 'b', toPersonId: 'c', amountPaise: 200 },
    ]);
  });

  it('uses at most n-1 transfers and reproduces every net position', () => {
    let seed = 99;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 200; round++) {
      const net: Record<string, number> = {};
      const ids = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + random(4));
      let sum = 0;
      ids.forEach((id, i) => {
        if (i === ids.length - 1) {
          net[id] = -sum;
        } else {
          const v = random(20001) - 10000;
          net[id] = v;
          sum += v;
        }
      });
      const transfers = simplifyDebts(net);
      expect(transfers.length).toBeLessThan(ids.length);
      // People whose net position is zero take no part in any transfer, so compare non-zero entries only.
      const strip = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).filter(([, v]) => v !== 0));
      expect(strip(netPositionAfter(transfers))).toEqual(strip(net));
    }
  });

  it('returns nothing when nobody owes anything', () => {
    expect(simplifyDebts({ a: 0, b: 0 })).toEqual([]);
  });
});

describe('computeFriendTotals', () => {
  it('sums what each friend owes me across groups', () => {
    const groupOne = computeGroupBalances(expenses, []).pairwise;
    const groupTwo = computeGroupBalances([makeExpense('x', ME_ID, 500, [ME_ID, ALICE_ID])], []).pairwise;
    expect(computeFriendTotals([groupOne, groupTwo], ME_ID)).toEqual([
      { personId: ALICE_ID, netPaise: 10250 },
      { personId: BOB_ID, netPaise: 10000 },
    ]);
  });
  it('reports money I owe as negative amounts', () => {
    const owed = computeGroupBalances([makeExpense('y', ALICE_ID, 9000, [ME_ID, ALICE_ID])], []).pairwise;
    expect(computeFriendTotals([owed], ME_ID)).toEqual([{ personId: ALICE_ID, netPaise: -4500 }]);
  });
});
