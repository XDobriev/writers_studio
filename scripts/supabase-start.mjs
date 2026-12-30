// Запуск стенда для db-replay.mjs: сбой скачивания образов Docker не должен ронять CI.
// Реестр по умолчанию (public.ecr.aws) иногда отвечает «Data limit exceeded», и на main из-за этого
// не выходил деплой. Те же версии образов Supabase публикует в ghcr.io.

const REGISTRIES = [undefined, 'ghcr.io']; // undefined — реестр по умолчанию у Supabase CLI
const ROUNDS = 2;
const PULL_FAILED = /failed to (pull docker image|display json stream)/;

/**
 * start(registry) и stop() — запуск и остановка стенда, wait() — пауза между кругами.
 * Повторяем только сбой скачивания: ошибка миграции возвращается сразу.
 */
export function startStand({ start, stop, wait, log = console.log }) {
  let result;
  for (let round = 0; round < ROUNDS; round++) {
    for (const registry of REGISTRIES) {
      if (result) {
        stop();
        if (!registry) wait();
        log(`Образы Docker не скачались, пробую ещё раз: ${registry ?? 'реестр по умолчанию'}`);
      }
      result = start(registry);
      // Контейнер storage иногда не успевает стать healthy с первого раза.
      if (!result.ok && /unhealthy/.test(result.out)) result = start(registry);
      if (result.ok || !PULL_FAILED.test(result.out)) return result;
    }
  }
  return result;
}
