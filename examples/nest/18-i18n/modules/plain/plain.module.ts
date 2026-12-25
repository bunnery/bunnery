/** An application without `I18nModule`: `@Locale()` has nothing to read. */
import { Module } from "@nestjs/common";
import { BasketModule } from "../basket/basket.module";

@Module({ imports: [BasketModule] })
export class PlainModule {}
