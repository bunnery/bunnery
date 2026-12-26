import { Module } from "@nestjs/common";
import { ResizeService } from "./resize.service";
import { SizesService } from "./sizes.service";

/** What a resize job needs, and nothing more. */
@Module({ providers: [SizesService, ResizeService] })
export class ResizeModule {}
