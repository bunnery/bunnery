/** What a resize job carries. */
export interface ResizeJob {
  /** The photo to resize. */
  photo: string;
}

/** What a resize job returns. */
export interface Resized {
  photo: string;
  files: string[];
  /** Where the job ran, as @bunnery/jobs reports it. */
  ranIn: string;
}
