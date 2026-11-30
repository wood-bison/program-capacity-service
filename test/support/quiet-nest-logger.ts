import { Logger } from '@nestjs/common';

// Tests break things on purpose (crashed consumer, database down).
// Their expected error logs would look like failures in the test output.
Logger.overrideLogger(false);
