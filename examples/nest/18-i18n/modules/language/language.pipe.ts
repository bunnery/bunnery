/** Pipes for `@Locale()`: the language's own name, and a check by the parameter's schema. */
import type { StandardSchemaV1 } from "@bunnery/common";
import type { ArgumentMetadata, PipeTransform } from "@nestjs/common";
import { BadRequestException, Injectable } from "@nestjs/common";

/** Turns a language tag into the language's own name: `"fr"` → `"français"`. */
@Injectable()
export class LanguageNamePipe implements PipeTransform<string, string> {
  transform(tag: string): string {
    return new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? tag;
  }
}

/**
 * The schema in a pipe's `ArgumentMetadata`, which NestJS 12 adds and NestJS
 * 11's type does not name, so it is read rather than assumed.
 */
function readSchema(metadata: ArgumentMetadata): StandardSchemaV1 | undefined {
  if (!("schema" in metadata)) return undefined;
  return isStandardSchema(metadata.schema) ? metadata.schema : undefined;
}

/** Whether `value` is a Standard Schema: an object with a `~standard` member. */
function isStandardSchema(value: unknown): value is StandardSchemaV1 {
  return typeof value === "object" && value !== null && "~standard" in value;
}

/**
 * Checks the value by the schema the decorator was given
 * (`@Locale({ schema, pipes: [SchemaCheckPipe] })`), which NestJS 12 puts in
 * the pipe's `ArgumentMetadata`; a `400` when it refuses.
 */
@Injectable()
export class SchemaCheckPipe implements PipeTransform<string, Promise<string>> {
  async transform(value: string, metadata: ArgumentMetadata): Promise<string> {
    const schema = readSchema(metadata);
    if (schema === undefined) return value;
    const result = await schema["~standard"].validate(value);
    if (result.issues !== undefined) {
      throw new BadRequestException(
        `This page is not available in ${value}: ${result.issues.map((issue) => issue.message).join("; ")}`,
      );
    }
    return value;
  }
}
