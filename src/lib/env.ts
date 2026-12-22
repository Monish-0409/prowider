function required(name: string, minLength = 1): string {
  const value = process.env[name];
  if (!value || value.length < minLength) {
    throw new Error(`Environment variable ${name} is missing or shorter than ${minLength} characters.`);
  }
  return value;
}

/** Read lazily, so `next build` works without secrets but requests never run without them. */
export const env = {
  get databaseUrl() { return required("DATABASE_URL"); },
  get webhookSecret() { return required("PAYMENT_WEBHOOK_SECRET", 16); },
  get testToolsPassword() { return required("TEST_TOOLS_PASSWORD", 8); },
  get sessionSecret() { return required("SESSION_SECRET", 16); },
  get cronSecret() { return required("CRON_SECRET", 16); },
};
