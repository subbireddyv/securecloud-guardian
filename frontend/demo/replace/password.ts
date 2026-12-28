/** The demo has no password, so it leaves out the login library and its worker. */
export function passwordStep(): Promise<never> {
  return Promise.reject(new Error("There are no passwords in this demo"));
}

export function endPasswordSteps(): void {
  // There is no worker to stop.
}
