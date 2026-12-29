import type {
  ContextId,
  ContextIdStrategy,
  HostComponentInfo,
} from "@nestjs/core";
import type { InvoiceJob, TenantRequest } from "./invoice.interface";
import { isBunJob } from "@bunnery/nest/jobs";
import { ContextIdFactory } from "@nestjs/core";

const trees = new Map<string, ContextId>();

/** One durable tree per tenant: a job's tenant is in its data. */
export const tenantStrategy: ContextIdStrategy = {
  attach(contextId, request) {
    // The strategy also sees HTTP requests: tell a job apart.
    if (!isBunJob<InvoiceJob>(request)) return undefined;
    const tenant = request.data.tenant;
    let tree = trees.get(tenant);
    if (tree === undefined) {
      tree = ContextIdFactory.create();
      trees.set(tenant, tree);
    }
    const durable = tree;
    const payload: TenantRequest = { tenant };
    return {
      // A durable provider is built once in its tenant's tree; the rest of
      // the job's providers stay per job.
      resolve: (info: HostComponentInfo) =>
        info.isTreeDurable ? durable : contextId,
      // The durable tree's REQUEST: it outlives the job, so it gets this.
      payload,
    };
  },
};
