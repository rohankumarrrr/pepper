'use strict';
const OWNER = { client_name: 'Pepper', language: 'en', country_codes: ['US'], user: { client_user_id: 'pepper-owner' } };
const HISTORY_DAYS = 730;

const KINDS = {
  bank: { products: ['transactions'], required_if_supported_products: ['liabilities'], optional_products: ['investments'], transactions: { days_requested: HISTORY_DAYS } },
  invest: { products: ['investments'] },
};

function linkConfig(kind) {
  const k = KINDS[kind || 'bank'];
  if (!k) throw Object.assign(new Error(`Pepper connects a bank or an investment account, not "${kind}".`), { status: 400 });
  return Object.assign({}, OWNER, k);
}
const updateConfig = accessToken => Object.assign({}, OWNER, { access_token: accessToken });

module.exports = { linkConfig, updateConfig, HISTORY_DAYS };
