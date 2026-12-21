import { Queue } from "bullmq";
import { redisOptions } from "./queues.js";
import { hashResetValue } from "../services/passwordReset.js";

export const PASSWORD_RESET_QUEUE = "password-reset-delivery";

// Redis checks all limits before incrementing any counter and expires every key.
const checkLimits = `
local retry = 0
for i, key in ipairs(KEYS) do
  local count = tonumber(redis.call('GET', key) or '0')
  if count >= tonumber(ARGV[(i-1)*2+1]) then
    retry = math.max(retry, redis.call('PTTL', key), 1)
  end
end
if retry > 0 then return retry end
for i, key in ipairs(KEYS) do
  if redis.call('INCR', key) == 1 then
    redis.call('PEXPIRE', key, ARGV[(i-1)*2+2])
  end
end
return 0`;

let producer;
function getProducer() {
  if (!producer) {
    producer = new Queue(PASSWORD_RESET_QUEUE, {
      connection: {
        ...redisOptions, maxRetriesPerRequest: 1, connectTimeout: 2000, commandTimeout: 2500,
      },
      skipWaitingForReady: true,
    });
    producer.on("error", () => console.error("[password-reset] queue unavailable"));
  }
  return producer;
}

export async function checkPasswordResetLimit(action, ip, email) {
  const redis = await getProducer().client;
  const key = `pm:password-reset:${action}:ip:${hashResetValue(ip)}`;
  const retry = action === "forgot"
    ? await redis.eval(checkLimits, 2, key, `pm:password-reset:forgot:email:${hashResetValue(email)}`, 5, 600_000, 3, 900_000)
    : await redis.eval(checkLimits, 1, key, 10, 600_000);
  return Math.ceil(retry / 1000);
}

export function enqueuePasswordReset(data) {
  return getProducer().add("deliver", data, {
    jobId: data.requestId,
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: true,
  });
}

export async function closePasswordResetQueue() {
  await producer?.close();
  producer = undefined;
}
