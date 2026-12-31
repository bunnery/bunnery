import type { Resized, ResizeJob } from "./photos.interface";
import { BunQueue } from "@bunnery/jobs";
import { InjectQueue } from "@bunnery/nest/jobs";
import { Body, Controller, Get, Param, Post } from "@nestjs/common";

type Images = BunQueue<ResizeJob, Resized>;

@Controller("photos")
export class PhotosController {
  constructor(@InjectQueue("images") private images: Images) {}

  @Post()
  async upload(@Body() body: ResizeJob) {
    const job = await this.images.add("resize", body);
    return { id: job.id };
  }

  @Get(":id")
  async result(@Param("id") id: string) {
    const job = await this.images.getJob(id);
    return { state: job?.state, result: job?.returnValue };
  }
}
