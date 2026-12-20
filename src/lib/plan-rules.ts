const common = {
  localEventsApi: 'unlimited', localTtsDaily: 'unlimited', points: true, links: true,
  customCommands: true, localTts: true, onlineTts: true, youtubeMusic: true,
} as const;

// Plan eligibility only. Clients must also check version and provider availability.
export const planRules = {
  free: {
    ...common, screens: 3, activeScreens: 3, scenes: 0, giftCounters: 2, activeActions: 7, activeEvents: 7,
    soundAlerts: 7, chatbotCommands: 7, interactionsPerModGame: 5,
    accountsPerPlatform: 1, presetsPerAccount: 3, presetScope: 'current',
    multiChatCss: false, premiumOverlays: false, lottie: false, video: false,
    giftJar: false, voiceImport: false, localVoices: ['Jeff'],
  },
  pro: {
    ...common, screens: 'unlimited', activeScreens: 'unlimited', scenes: 'unlimited', giftCounters: 'multiple',
    activeActions: 'unlimited', activeEvents: 'unlimited', soundAlerts: 'unlimited', chatbotCommands: 'unlimited',
    interactionsPerModGame: 'unlimited', accountsPerPlatform: 'multiple',
    presetsPerAccount: 'unlimited', presetScope: 'any', multiChatCss: true, premiumOverlays: true,
    lottie: true, video: true, giftJar: true, voiceImport: true,
    localVoices: ['Jeff', 'Cadu', 'Faber'],
  },
} as const;
