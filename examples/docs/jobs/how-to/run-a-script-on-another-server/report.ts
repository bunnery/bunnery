// What a run is given, and what it answers: shared by both ends.
export interface ReportArgs {
  day: string;
}

export interface Report {
  day: string;
  rows: number;
}
