/**
 * A stylesheet import, with no exports. The repo type-checks the UI embeds'
 * source (the @bunnery/source condition), which imports some; a reader's app
 * reads the shipped declarations instead, which import none.
 */
declare module "*.css";
