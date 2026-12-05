import datetime as dt, io, unittest
from index import check, newest

def page(times, next_token=None):
    body = ''.join(f'<Contents><LastModified>{t}</LastModified></Contents>' for t in times)
    if next_token:
        body += f'<NextContinuationToken>{next_token}</NextContinuationToken>'
    return io.BytesIO(f'<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">{body}</ListBucketResult>'.encode())

NOW = dt.datetime(2026, 12, 6, 7, tzinfo=dt.timezone.utc)

class T(unittest.TestCase):
    def test_newest_across_pages(self):
        pages = iter([page(['2026-12-04T00:01:00.000Z'], 'x'), page(['2026-12-05T00:05:00.000Z'])])
        self.assertEqual(newest('b', 'p/', 't', lambda r, timeout: next(pages)).day, 5)
    def test_fresh(self):
        self.assertEqual(check(NOW - dt.timedelta(hours=7), NOW, 26), 7.0)
    def test_missed_night(self):
        with self.assertRaises(RuntimeError):
            check(NOW - dt.timedelta(hours=31), NOW, 26)
    def test_empty(self):
        with self.assertRaises(RuntimeError):
            check(newest('b', 'p/', 't', lambda r, timeout: page([])), NOW, 26)

if __name__ == '__main__':
    unittest.main()
