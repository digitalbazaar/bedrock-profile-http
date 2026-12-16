/*!
 * Copyright (c) 2026 Digital Bazaar, Inc.
 */
import * as bedrock from '@bedrock/core';
import * as brAccount from '@bedrock/account';
import {profileAgents} from '@bedrock/profile';

const {util: {BedrockError}} = bedrock;

// products that every profile needs
const REQUIRED_PRODUCTS = ['edv', 'webkms'];

/**
 * Gets the `profiles` section of an account's policy.
 *
 * @param {object} options - The options to use.
 * @param {string} options.accountId - The ID of the account.
 *
 * @returns {Promise<object>} The `profiles` section; empty if the policy has
 *   none.
 */
export async function getProfilePolicy({accountId} = {}) {
  const {profiles = {}} = await brAccount.getPolicy({id: accountId});
  return profiles;
}

/**
 * Gets the products to create meters for. `defaultProducts` in the account's
 * policy replaces the whole list in the `profile-http` config; the two are
 * not merged, so that a product left out of the policy is never used.
 *
 * @param {object} options - The options to use.
 * @param {object} options.profilePolicy - From `getProfilePolicy()`.
 *
 * @returns {object} A map of service type to product ID.
 */
export function getDefaultProducts({profilePolicy} = {}) {
  const {defaultProducts} = profilePolicy;
  if(defaultProducts === undefined) {
    return bedrock.config['profile-http'].defaultProducts;
  }
  const missing = REQUIRED_PRODUCTS.filter(type => !defaultProducts?.[type]);
  if(missing.length > 0) {
    throw new BedrockError(
      'Invalid account policy; "profiles.defaultProducts" must include: ' +
      `${missing.join(', ')}.`, {
        name: 'DataError',
        details: {httpStatusCode: 500, public: false}
      });
  }
  return defaultProducts;
}

/**
 * Throws if the account has reached its maximum number of profile agents.
 * `limits.profileAgents` in the account's policy is used if set, otherwise
 * the limit in the `profile-http` config; -1 is unlimited.
 *
 * @param {object} options - The options to use.
 * @param {string} options.accountId - The ID of the account.
 * @param {object} options.profilePolicy - From `getProfilePolicy()`.
 *
 * @returns {Promise<undefined>} Resolves if the limit has not been reached.
 */
export async function checkProfileAgentLimit({accountId, profilePolicy} = {}) {
  const limit = profilePolicy.limits?.profileAgents ??
    bedrock.config['profile-http'].limits?.profileAgents;
  if(limit === -1) {
    return;
  }
  const {count} = await profileAgents.count({accountId});
  if(count >= limit) {
    throw new BedrockError(
      'Permission denied; Maximum profile agents for account ' +
      `"${limit}" already reached.`, {
        name: 'NotAllowedError',
        details: {
          httpStatusCode: 403,
          public: true
        }
      });
  }
}
