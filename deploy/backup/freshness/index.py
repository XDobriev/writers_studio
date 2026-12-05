"""Падает, если в бакете нет свежего снимка restic. Ошибку ловит алерт Yandex Monitoring."""
import datetime as dt
import os
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

NS = '{http://s3.amazonaws.com/doc/2006-03-01/}'


def newest(bucket, prefix, token, opener=urllib.request.urlopen):
    latest, continuation = None, None
    while True:
        query = {'list-type': '2', 'prefix': prefix}
        if continuation:
            query['continuation-token'] = continuation
        request = urllib.request.Request(
            f'https://storage.yandexcloud.net/{bucket}?{urllib.parse.urlencode(query)}',
            headers={'X-YaCloud-SubjectToken': token})
        with opener(request, timeout=20) as response:
            root = ET.fromstring(response.read())
        for item in root.iter(f'{NS}LastModified'):
            when = dt.datetime.fromisoformat(item.text.replace('Z', '+00:00'))
            latest = when if latest is None or when > latest else latest
        continuation = root.findtext(f'{NS}NextContinuationToken')
        if not continuation:
            return latest


def check(latest, now, max_age_hours):
    if latest is None:
        raise RuntimeError('Снимков в бакете нет')
    age = (now - latest).total_seconds() / 3600
    if age > max_age_hours:
        raise RuntimeError(f'Последний снимок {age:.1f} ч назад, порог {max_age_hours} ч')
    return round(age, 1)


def handler(event, context):
    age = check(newest(os.environ['BUCKET'], os.environ['PREFIX'], context.token['access_token']),
                dt.datetime.now(dt.timezone.utc), float(os.environ.get('MAX_AGE_HOURS', '26')))
    print(f'Свежая копия: {age} ч назад')
    return {'statusCode': 200, 'body': f'ok {age}h'}
