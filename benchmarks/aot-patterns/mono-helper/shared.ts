/** Four record kinds that share two fields, at different places. */
export class Job {
  constructor(
    public readonly id: number,
    public readonly name: string,
    public readonly size: number,
  ) {}
}
export class Ban {
  constructor(
    public readonly reason: string,
    public readonly size: number,
    public readonly name: string,
  ) {}
}
export class Key {
  constructor(
    public readonly size: number,
    public readonly name: string,
  ) {}
}
export class Route {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly name: string,
    public readonly size: number,
  ) {}
}
export const JOBS = [new Job(1, "mail", 3), new Job(2, "sms", 4)];
export const BANS = [new Ban("abuse", 2, "ip"), new Ban("spam", 5, "user")];
export const KEYS = [new Key(7, "k1"), new Key(8, "k22")];
export const ROUTES = [
  new Route("GET", "/a", "a", 1),
  new Route("POST", "/b", "bb", 9),
];
