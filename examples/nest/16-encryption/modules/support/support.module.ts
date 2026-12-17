/** The support gateways. */
import { Module } from "@nestjs/common";
import { PlainSupportGateway, SupportGateway } from "./support.gateway";

@Module({ providers: [PlainSupportGateway, SupportGateway] })
export class SupportModule {}
