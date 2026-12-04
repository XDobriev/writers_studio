import { describe, expect, it } from 'vitest';
import { billingFailureEmail } from '../../supabase/functions/_shared/billingFailureEmail';
import { billingReminderEmail } from '../../supabase/functions/_shared/billingReminderEmail';
import { retentionEmail } from '../../supabase/functions/_shared/retentionEmail';

const mails = {
  'неудачное списание': billingFailureEmail('2026-12-10T00:00:00Z'),
  'напоминание о списании': billingReminderEmail('2026-12-10T00:00:00Z', '349 ₽', 'месяц'),
  'возвращение': retentionEmail('Анна', 'Север', 'https://avtorstudio.com/unsubscribe?token=t1'),
};

describe('общий макет писем', () => {
  it.each(Object.entries(mails))('%s: дизайн писем входа', (_, mail) => {
    expect(mail.html).toContain('https://avtorstudio.com/logo-email.png');
    expect(mail.html).toContain('background-color:#1E1914');
    expect(mail.html).toContain('background-color:#F5EFE3');
    expect(mail.html).toContain('background-color:#C45A3A');
    expect(mail.html).toContain('href="https://avtorstudio.com/books"');
  });

  it('письмо о возвращении содержит ссылку отписки в обеих версиях', () => {
    const mail = mails['возвращение'];
    expect(mail.html).toContain('href="https://avtorstudio.com/unsubscribe?token=t1"');
    expect(mail.plaintext).toContain('https://avtorstudio.com/unsubscribe?token=t1');
  });

  it('экранирует пользовательские имя и название книги', () => {
    const { html } = retentionEmail('<a href=x>', '<img src=y>', 'https://avtorstudio.com/unsubscribe?token=t1');
    expect(html).not.toContain('<a href=x>');
    expect(html).not.toContain('<img src=y>');
  });
});
