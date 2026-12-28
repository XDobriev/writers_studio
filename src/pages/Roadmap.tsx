// Публичная дорожная карта: пройденный путь и приглашение предложить идею.
// Планов и сроков не пишем: обещание без даты честнее сорванной. Месяцы берутся из src/data/releases.ts.
import { Link } from 'react-router-dom';
import { NewsTabs } from '../components/NewsTabs';
import { PublicPage } from '../components/PublicPage';
import { RoadMap } from '../components/RoadMap';
import { breadcrumbJsonLd, useJsonLd } from '../lib/useJsonLd';
import { usePageMeta } from '../lib/usePageMeta';
import '../styles/releases.css';

export default function Roadmap() {
  usePageMeta({
    title: 'Дорожная карта — Авторская студия',
    description: 'Что уже сделано в Авторской студии и как предложить свою идею.',
    path: '/roadmap',
  });
  useJsonLd('breadcrumb', breadcrumbJsonLd('Дорожная карта', '/roadmap'));
  return (
    <PublicPage
      path="/roadmap"
      signup
      title="Дорожная карта"
      lead="Путь, который студия уже прошла. Сроков не обещаем: многое решают письма авторов."
    >
      <NewsTabs current="/roadmap" />
      <RoadMap>
        <section className="road__next">
          <h2>Куда идти дальше</h2>
          <p>Выбираем следующую большую функцию. Напишите, чего вам не хватает в работе над книгой: это поможет решить.</p>
          <a href="mailto:hello@avtorstudio.com" className="btn btn--primary">Предложить свою идею</a>
          <p className="road__mail">hello@avtorstudio.com</p>
        </section>
      </RoadMap>
      <p className="road__all"><Link to="/changelog">Все изменения по датам</Link></p>
    </PublicPage>
  );
}
