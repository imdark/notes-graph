import test from 'ava';

import { clipYoutubePlayers, youtubeVideoId } from '../controller';

test('YouTube links give their video id; other links none', t => {
  t.is(
    youtubeVideoId('https://www.youtube.com/watch?v=abcdefghijk'),
    'abcdefghijk'
  );
  t.is(youtubeVideoId('https://youtu.be/abcdefghijk?t=3'), 'abcdefghijk');
  t.is(
    youtubeVideoId('https://www.youtube.com/shorts/abcdefghijk'),
    'abcdefghijk'
  );
  t.is(youtubeVideoId('https://www.youtube.com/@channel'), null);
  t.is(youtubeVideoId('https://x.com/a/status/1'), null);
});

test('a YouTube page gets its own player unless its file came along', t => {
  const page = 'https://www.youtube.com/watch?v=abcdefghijk';
  t.deepEqual(clipYoutubePlayers(page, 'Talk', [], false), [
    { url: page, videoId: 'abcdefghijk', title: 'Talk' },
  ]);
  t.deepEqual(clipYoutubePlayers(page, 'Talk', [], true), []);
});

test('embedded YouTube videos are kept once each, at most four', t => {
  const embeds = [
    'https://www.youtube.com/embed/aaaaaaaaaaa',
    'https://www.youtube.com/embed/aaaaaaaaaaa',
    'https://www.youtube.com/embed/bbbbbbbbbbb',
    'https://www.youtube.com/embed/ccccccccccc',
    'https://www.youtube.com/embed/ddddddddddd',
    'https://www.youtube.com/embed/eeeeeeeeeee',
    'https://example.com/not-youtube',
  ];
  const players = clipYoutubePlayers(
    'https://blog.com/post',
    'Post',
    embeds,
    false
  );
  t.deepEqual(
    players.map(p => p.videoId),
    ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ccccccccccc', 'ddddddddddd']
  );
  t.is(players[0].url, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
});
