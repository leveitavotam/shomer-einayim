const captcha = [
  'https://www.google.com/recaptcha/*',
  'https://www.recaptcha.net/recaptcha/*',
  'https://newassets.hcaptcha.com/captcha/*',
  'https://assets.hcaptcha.com/captcha/*',
  'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/*'
];

const documentStart = {
  matches: ['<all_urls>'],
  excludeMatches: captcha,
  runAt: 'document_start',
  allFrames: true,
  matchOriginAsFallback: true
};

export const filterScripts = [
  { ...documentStart, id: 'shomer-main', js: ['content/main-world.js'], world: 'MAIN' },
  {
    ...documentStart,
    id: 'shomer-content',
    js: [
      'content/site.js', 'content/network-policy.js', 'content/placeholder.js', 'content/audio-controls.js',
      'content/content.js', 'content/textfilter-lib.js', 'content/text.js'
    ]
  },
  {
    ...documentStart,
    id: 'shomer-hide',
    excludeMatches: [...captcha, 'https://mail.google.com/*'],
    css: ['content/hide.css']
  },
  {
    id: 'shomer-gmail',
    matches: ['https://mail.google.com/mail/*'],
    css: ['content/gmail-toolbar.css'],
    js: ['content/gmail-toolbar.js'],
    runAt: 'document_idle'
  }
];
