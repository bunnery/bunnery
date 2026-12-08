/** The types of the app module. */

/** What `AppModule.forRoot()` takes besides the instance. */
export interface AppModuleOptions {
  /**
   * Whether `AuthGuard` guards every route (`APP_GUARD`). Default `true`;
   * `false` is the example's negative control, an app without the guard.
   */
  readonly globalGuard?: boolean;
}

/** What `GET /health` answers. */
export interface HealthAnswer {
  /** Always `true` while the app answers. */
  readonly up: true;
  /** Whether the request carried a session (`@CurrentUser()` is `null` without one). */
  readonly signedIn: boolean;
}
