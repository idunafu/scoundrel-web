export const MAX_HEALTH = 20;
export const ROOM_SIZE = 4;
export const SKIP_ROOM = 2 * ROOM_SIZE;
export const MAX_MONSTER_RANK = 14;

const rankLabels = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const groups = [
  ["♣", "monster", MAX_MONSTER_RANK],
  ["♠", "monster", MAX_MONSTER_RANK],
  ["♦", "weapon", 10],
  ["♥", "potion", 10],
];

export const CARDS = Object.freeze([
  null,
  ...groups.flatMap(([suit, kind, highestRank]) =>
    Array.from({ length: highestRank - 1 }, (_, index) => {
      const rank = index + 2;
      return Object.freeze({ suit, kind, rank, label: rankLabels[rank] ?? String(rank) });
    }),
  ),
]);

export class Game {
  #dungeon;
  #discard = [];
  #avoidedCount = 0;
  #room = Array(ROOM_SIZE).fill(0);
  #health = MAX_HEALTH;
  #weapon = 0;
  #weaponLimit = 0;
  #weaponMonsters = [];
  #potionUsed = false;
  #canSkip = false;
  #picksRemaining = 0;
  #monsterRankRemaining;
  #score = null;

  constructor(deck) {
    this.#dungeon = Array.from(deck);
    if (
      this.#dungeon.length === 0 ||
      new Set(this.#dungeon).size !== this.#dungeon.length ||
      this.#dungeon.some((id) => !Number.isInteger(id) || id < 1 || id >= CARDS.length)
    ) {
      throw new RangeError("The deck must contain unique card IDs between 1 and 44");
    }
    this.#monsterRankRemaining = this.#dungeon.reduce((total, id) => {
      const card = CARDS[id];
      return total + (card.kind === "monster" ? card.rank : 0);
    }, 0);
    this.#openRoom(true);
  }

  #openRoom(allowSkip) {
    for (let slot = 0; slot < ROOM_SIZE && this.#dungeon.length; slot += 1) {
      if (this.#room[slot] === 0) this.#room[slot] = this.#dungeon.shift();
    }
    this.#avoidedCount = Math.min(this.#avoidedCount, this.#dungeon.length);
    const count = this.#room.filter(Boolean).length;
    if (count > 0) this.#potionUsed = false;
    this.#picksRemaining = Math.min(ROOM_SIZE - 1, count);
    this.#canSkip = allowSkip && count === ROOM_SIZE;
  }

  #actionMask() {
    if (this.#score !== null) return 0;
    let mask = this.#canSkip ? 1 << SKIP_ROOM : 0;
    for (let slot = 0; slot < ROOM_SIZE; slot += 1) {
      const card = CARDS[this.#room[slot]];
      if (!card) continue;
      mask |= 1 << slot;
      if (card.kind === "monster" && card.rank <= this.#weaponLimit) {
        mask |= 1 << (slot + ROOM_SIZE);
      }
    }
    return mask;
  }

  observe() {
    const actionMask = this.#actionMask();
    const legalActions = [];
    for (let action = 0; action <= SKIP_ROOM; action += 1) {
      if (actionMask & (1 << action)) legalActions.push(action);
    }
    return {
      room: [...this.#room],
      health: this.#health,
      weapon: this.#weapon,
      weaponLimit: this.#weaponLimit,
      weaponMonsters: [...this.#weaponMonsters],
      potionUsed: this.#potionUsed,
      picksRemaining: this.#picksRemaining,
      dungeonCount: this.#dungeon.length,
      actionMask,
      legalActions,
      score: this.#score,
      done: this.#score !== null,
      won: this.#score !== null && this.#health > 0,
    };
  }

  cardPiles() {
    return {
      discard: [...this.#discard],
      avoided: this.#dungeon.slice(this.#dungeon.length - this.#avoidedCount),
      dungeon: [...this.#dungeon],
    };
  }

  step(action) {
    if (
      !Number.isInteger(action) || action < 0 || action > SKIP_ROOM ||
      !(this.#actionMask() & (1 << action))
    ) {
      throw new RangeError(`Illegal action: ${action}`);
    }

    if (action === SKIP_ROOM) {
      // All avoided cards occupy a contiguous segment at the bottom of the deck.
      this.#dungeon.push(...this.#room);
      this.#avoidedCount += ROOM_SIZE;
      this.#room.fill(0);
      this.#openRoom(false);
      return;
    }

    const useWeapon = action >= ROOM_SIZE;
    const slot = useWeapon ? action - ROOM_SIZE : action;
    const id = this.#room[slot];
    const { kind, rank } = CARDS[id];
    this.#room[slot] = 0;
    this.#picksRemaining -= 1;
    this.#canSkip = false;

    if (kind === "monster") {
      this.#monsterRankRemaining -= rank;
      let damage = rank;
      if (useWeapon) {
        this.#weaponMonsters.push(id);
        this.#weaponLimit = rank;
        damage = Math.max(0, rank - CARDS[this.#weapon].rank);
      } else {
        this.#discard.push(id);
      }
      this.#health = Math.max(0, this.#health - damage);
    } else if (kind === "weapon") {
      if (this.#weapon) this.#discard.push(this.#weapon, ...this.#weaponMonsters);
      this.#weapon = id;
      this.#weaponLimit = MAX_MONSTER_RANK;
      this.#weaponMonsters = [];
    } else {
      this.#discard.push(id);
      if (!this.#potionUsed) {
        this.#health = Math.min(MAX_HEALTH, this.#health + rank);
        this.#potionUsed = true;
      }
    }

    if (this.#health === 0) {
      this.#score = this.#monsterRankRemaining ? -this.#monsterRankRemaining : 0;
    } else if (this.#picksRemaining === 0) {
      this.#openRoom(true);
      if (this.#picksRemaining === 0) {
        const bonus = kind === "potion" && this.#health === MAX_HEALTH ? rank : 0;
        this.#score = this.#health + bonus;
      }
    }
  }
}
