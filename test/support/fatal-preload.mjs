setTimeout(
  () => {
    if (process.env.FATAL_KIND === 'uncaughtException') {
      throw new Error('test: thrown error');
    }
    void Promise.reject(new Error('test: lost promise'));
  },
  Number(process.env.FATAL_AFTER_MS ?? 2500),
);
