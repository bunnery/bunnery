/**
 * The first-party summon provider for Fly.io: `flyMachines`, a Fly Machine
 * per summoned unit, woken from a pool of stopped Machines or created to
 * destroy itself on exit, through the Machines REST API.
 *
 * @module
 */
export { flyMachines, type FlyMachinesOptions } from "./fly/machines";
