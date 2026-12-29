import type { AsyncApiDocument } from "@bunnery/common/lib/docs";

// What your app's live channel sends and receives, written as
// AsyncAPI 3.0. Another service, or your app, may produce it.
export const orderEvents: AsyncApiDocument = {
  asyncapi: "3.0.0",
  info: {
    title: "Order events",
    version: "1.0.0",
    description: "Follow an order from payment to delivery.",
  },
  servers: {
    live: { host: "localhost:3000", protocol: "ws", pathname: "/live" },
  },
  channels: {
    order: {
      address: "/orders/{orderId}",
      parameters: { orderId: { description: "The order's id." } },
      messages: {
        shipped: {
          name: "shipped",
          summary: "The order left the warehouse.",
          payload: {
            type: "object",
            required: ["orderId", "carrier"],
            properties: {
              orderId: { type: "string" },
              carrier: { type: "string", examples: ["DHL"] },
            },
          },
        },
        cancel: {
          name: "cancel",
          summary: "Ask to cancel the order.",
          payload: {
            type: "object",
            properties: { reason: { type: "string", maxLength: 200 } },
          },
        },
      },
    },
  },
  operations: {
    onShipped: {
      action: "send",
      channel: { $ref: "#/channels/order" },
      messages: [{ $ref: "#/channels/order/messages/shipped" }],
    },
    cancelOrder: {
      action: "receive",
      channel: { $ref: "#/channels/order" },
      messages: [{ $ref: "#/channels/order/messages/cancel" }],
    },
  },
};
