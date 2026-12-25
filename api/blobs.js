'use strict';
const BLOB_KEYS = {
  items: 'plaid/items', tokens: 'plaid/tokens',
  store: 'plaid/store/', storeState: 'plaid/store/state', storeRemoved: 'plaid/store/removed', storeTxns: 'plaid/store/txns/',
  openings: 'local/openings', matched: 'local/matched', replan: 'local/replan', logo: 'logo/', logoFound: 'local/logo-found',
  sfAccess: 'simplefin/access', sfRead: 'simplefin/read', sfAsked: 'simplefin/asked',
  journal: 'hub/journal',
};

module.exports = { BLOB_KEYS };
