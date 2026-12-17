// Release-controlled trust anchor. Never accept keys supplied by a downloaded dataset.
// Activation requires a separate data key, reviewed public anchor and successful deployment probes.
export const DATA_CHANNEL = Object.freeze({
    enabled: false,
    base: 'https://raw.githubusercontent.com/zonkeynet/Q-Radio-Geo/data-live/v1/',
    keys: [{ keyid: '7c9b9a9e87bd3ffc7fc5fd4bf24f6299ea9f69099cce53d07ce16b66a7c09cb5',
        public: '646b1a7f4d140a711721cd5d3a762896780ef77db25827ca28baf21c86636239' }]
});
