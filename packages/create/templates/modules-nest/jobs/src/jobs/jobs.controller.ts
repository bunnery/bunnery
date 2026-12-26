import type { Added, JobParams, JobStatus, Welcome } from "./jobs.dto";
import {
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Post,
} from "@nestjs/common";
import { Validate, ValidBody, ValidParams } from "@bunnery/nest";
import { InvalidDto, ProblemDto } from "../app.dto";
import { AddedDto, JobParamsDto, JobStatusDto, WelcomeDto } from "./jobs.dto";
import { JobsService } from "./jobs.service";

/** `POST /welcome` adds a job; `GET /welcome/:id` reads it. */
@Controller("welcome")
export class JobsController {
  constructor(@Inject(JobsService) private readonly jobs: JobsService) {}

  /** Adds a `sendWelcome` job and answers at once with its id; the worker runs it in the background. */
  @Post()
  @HttpCode(202)
  @Validate({ body: WelcomeDto, responses: { 202: AddedDto, 400: InvalidDto } })
  async add(@ValidBody() body: Welcome): Promise<Added> {
    return { id: await this.jobs.welcome(body.email) };
  }

  /** A job's state, and what it answered once it has finished. */
  @Get(":id")
  @Validate({
    params: JobParamsDto,
    responses: { 200: JobStatusDto, 404: ProblemDto },
  })
  async read(@ValidParams() params: JobParams): Promise<JobStatus> {
    const status = await this.jobs.status(params.id);
    if (!status)
      throw new NotFoundException({ error: "There is no such job." });
    return status;
  }
}
