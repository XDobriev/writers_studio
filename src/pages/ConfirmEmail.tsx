import { Link, useSearchParams } from 'react-router-dom';
import { TokenAction } from '../components/TokenAction';
import { confirmContactEmail } from '../lib/marketingConsent';

/** Подтверждение почты для писем о книге: ссылка из письма (docs/features/letters-consent.md). */
export default function ConfirmEmail() {
  const token = useSearchParams()[0].get('token') ?? '';
  return (
    <TokenAction
      title="Почта для писем о книге"
      label="Подтвердить"
      valid={/^[0-9a-f]{64}$/i.test(token)}
      run={() => confirmContactEmail(token)}
      messages={{
        idle: 'Нажмите кнопку, и письма о вашей книге будут приходить на этот адрес.',
        busy: 'Подтверждаем…',
        done: 'Почта подтверждена. Отключить письма можно в настройках или по ссылке в любом из них.',
        invalid: 'Ссылка не действует: она устарела или вы запросили новую. Отправить письмо ещё раз можно в настройках профиля.',
        error: 'Не получилось подтвердить. Проверьте соединение и попробуйте ещё раз.',
      }}
      after={<Link className="btn" to="/books">К моим книгам</Link>}
    />
  );
}
