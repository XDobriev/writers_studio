// Отдельно от auth.tsx: errors.ts переводит те же ошибки, а окна внутри auth.tsx сами зависят от errors.ts (T-53).
const SUPABASE_ERRORS: Record<string, string> = {
  'Invalid login credentials': 'Неверная почта или пароль. Проверьте раскладку и регистр.',
  'Email not confirmed': 'Почта не подтверждена. Проверьте входящие письма.',
  'User already registered': 'Пользователь с этой почтой уже зарегистрирован.',
  'Password should be at least 6 characters.': 'Пароль должен содержать не менее 6 символов.',
  'Signup requires a valid password': 'Необходимо задать пароль.',
  'Email rate limit exceeded': 'Слишком много попыток. Повторите позже.',
  'For security purposes, you can only request this once every 60 seconds': 'По соображениям безопасности — не чаще одного запроса в 60 секунд.',
  'Unable to validate email address: invalid format': 'Неверный формат адреса электронной почты.',
  consent_required: 'Аккаунта ещё нет. Откройте «Регистрация», отметьте согласие и войдите этим же способом.',
  registration_closed: 'Регистрация временно закрыта.',
  'Auth session missing!': 'Сессия устарела. Запросите новую ссылку.',
  'New password should be different from the old password.': 'Новый пароль должен отличаться от текущего.',
};

export function translateAuthError(msg: string): string {
  return SUPABASE_ERRORS[msg] ?? msg;
}
