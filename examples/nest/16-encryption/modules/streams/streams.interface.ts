/** What the streaming routes answer. */

/** A price, read from the service that counts its reads. */
export interface Price {
  /** The product. */
  sku: string;
  /** Its price, in cents. */
  cents: number;
  /** How many times the service was asked, this answer included. */
  read: number;
}

/** What `POST /raw` saw of the body. */
export interface RawEcho {
  /** `req.rawBody`'s length, in bytes. */
  bytes: number;
  /** `req.rawBody` as text. */
  text: string;
}
