import { useSearchParams } from 'react-router-dom';
import { TokenAction } from '../components/TokenAction';
import { unsubscribeMarketing } from '../lib/marketingConsent';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Отписка по ссылке из письма. */
export default function Unsubscribe() {
  const token = useSearchParams()[0].get('token') ?? '';
  return (
    <TokenAction
      title="Отписка от писем"
      label="Отписаться"
      valid={UUID_RE.test(token)}
      run={() => unsubscribeMarketing(token)}
      messages={{
        idle: 'Отключить письма о книге: итоги недели, советы, напоминания и предложения? Письма об оплате и восстановлении пароля продолжат приходить.',
        busy: 'Отключаем…',
        done: 'Готово. Таких писем больше не будет.',
        invalid: 'Ссылка отписки недействительна. Отключить письма можно в настройках профиля.',
        error: 'Не получилось отписаться. Проверьте соединение и попробуйте ещё раз.',
      }}
    />
  );
}
