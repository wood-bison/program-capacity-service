import { replayDeadLetters } from '../messaging/kafka/dead-letter.replay.js';
import { readArg } from './args.js';
import { cliTopics, createCliKafka } from './cli-env.js';

const reason = readArg('reason');
if (reason === undefined) {
  process.stderr.write(
    'usage: dlq-replay --reason <x-dlq-reason> [--group <consumer group>]\n',
  );
  process.exit(2);
}

const result = await replayDeadLetters(createCliKafka('dlq-replay'), {
  dlqTopic: cliTopics.dlq,
  reason,
  groupId: readArg('group'),
});
process.stdout.write(
  `replayed: ${result.replayed}, skipped: ${result.skipped}\n`,
);
