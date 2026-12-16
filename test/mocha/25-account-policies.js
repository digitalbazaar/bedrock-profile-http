/*!
 * Copyright (c) 2026 Digital Bazaar, Inc.
 */
import * as database from '@bedrock/mongodb';
import * as helpers from './helpers.js';
import {meters as bedrockMeters} from '@bedrock/meter';
import {config} from '@bedrock/core';
// apisauce is a wrapper around axios that provides improved error handling
import {create} from 'apisauce';
import https from 'node:https';
import {mockData} from './mock.data.js';

const LIMIT_MESSAGE =
  'Permission denied; Maximum profile agents for account "1" already reached.';

describe('account policies', () => {
  const cfg = config['profile-http'];
  const profile = 'did:example:1234';
  const edv = mockData.productIdMap.get('edv');
  const webkms = mockData.productIdMap.get('webkms');
  // not in the config, so its use shows that the policy was read
  const otherWebkms = mockData.productIdMap.get('webkms-other');
  let account;
  let api;
  let passportStub;
  let savedLimit;
  before(async () => {
    await helpers.prepareDatabase(mockData);
    passportStub = helpers.stubPassport();
    ({account: {id: account}} = mockData.accounts['alpha@example.com']);
    api = create({
      baseURL: `https://${config.server.host}`,
      headers: {Accept: 'application/ld+json, application/json'},
      httpsAgent: new https.Agent({rejectUnauthorized: false})
    });
    savedLimit = cfg.limits.profileAgents;
  });
  after(async () => {
    passportStub.restore();
  });
  afterEach(async () => {
    _setPolicy(undefined);
    cfg.limits.profileAgents = savedLimit;
    delete cfg.defaultProducts['vc-issuer'];
    await helpers.removeCollections(['profile-profileAgent']);
  });

  // sets the policy of the test account
  function _setPolicy(policy) {
    const {accounts} = config.account.policyManagement.policyAssignments;
    if(policy) {
      accounts[account] = policy;
    } else {
      delete accounts[account];
    }
  }

  async function _createProfile() {
    return api.post('/profiles', {account, didMethod: 'key'});
  }

  async function _countMeters(query = {}) {
    return database.collections['meter-meter'].countDocuments(query);
  }

  function _shouldBeLimited(result) {
    result.status.should.equal(403);
    result.data.name.should.equal('NotAllowedError');
    result.data.message.should.equal(LIMIT_MESSAGE);
  }

  describe('products', () => {
    it('use the products in the policy in place of the config', async () => {
      // in the config but not in the policy, so it must not be used
      cfg.defaultProducts['vc-issuer'] = mockData.productIdMap.get('vc-issuer');
      const products = {
        edv,
        webkms: otherWebkms,
        'vc-verifier': mockData.productIdMap.get('vc-verifier')
      };
      _setPolicy({profiles: {defaultProducts: products}});
      const result = await _createProfile();
      result.status.should.equal(200);
      const {meters} = result.data;
      meters.map(({meter}) => meter.serviceType).should.have.members(
        ['edv', 'webkms', 'vc-verifier']);
      for(const {meter} of meters) {
        const id = meter.id.split('/').pop();
        const record = await bedrockMeters.get({id});
        record.meter.product.id.should.equal(products[meter.serviceType]);
      }
    });
    it('use the config when the policy has no products', async () => {
      cfg.defaultProducts['vc-issuer'] = mockData.productIdMap.get('vc-issuer');
      _setPolicy({profiles: {limits: {profileAgents: 1}}});
      const result = await _createProfile();
      result.status.should.equal(200);
      result.data.meters.map(({meter}) => meter.serviceType)
        .should.have.members(['edv', 'webkms', 'vc-issuer']);
    });
    it('use the policy\'s "webkms" product for a profile agent', async () => {
      _setPolicy({profiles: {defaultProducts: {edv, webkms: otherWebkms}}});
      const query = {'meter.product.id': otherWebkms};
      const initial = await _countMeters(query);
      const result = await api.post('/profile-agents', {account, profile});
      result.status.should.equal(200);
      const after = await _countMeters(query);
      after.should.equal(initial + 1);
    });
    for(const [missing, defaultProducts] of [
      ['edv', {webkms}], ['webkms', {edv}]
    ]) {
      it(`fail before creating meters if "${missing}" is missing`, async () => {
        _setPolicy({profiles: {defaultProducts}});
        const initial = await _countMeters();
        const result1 = await _createProfile();
        result1.status.should.equal(500);
        const result2 = await api.post('/profile-agents', {account, profile});
        result2.status.should.equal(500);
        (await _countMeters()).should.equal(initial);
      });
    }
  });

  describe('profile agent limit', () => {
    it('apply the policy limit to new profiles', async () => {
      _setPolicy({profiles: {limits: {profileAgents: 1}}});
      (await _createProfile()).status.should.equal(200);
      const initial = await _countMeters();
      _shouldBeLimited(await _createProfile());
      (await _countMeters()).should.equal(initial);
    });
    it('apply the policy limit to new profile agents', async () => {
      _setPolicy({profiles: {limits: {profileAgents: 1}}});
      const result = await api.post('/profile-agents', {account, profile});
      result.status.should.equal(200);
      const initial = await _countMeters();
      _shouldBeLimited(await api.post('/profile-agents', {account, profile}));
      (await _countMeters()).should.equal(initial);
    });
    it('not apply the limit to profile agents without an account', async () => {
      _setPolicy({profiles: {limits: {profileAgents: 1}}});
      const result = await api.post('/profile-agents', {account, profile});
      result.status.should.equal(200);
      const initial = await _countMeters();
      // the account is at its limit, but does not hold these
      for(const body of [{profile}, {profile, token: 'test-token'}]) {
        const {status, data} = await api.post('/profile-agents', body);
        status.should.equal(200);
        should.not.exist(data.profileAgent.account);
      }
      (await _countMeters()).should.equal(initial + 2);
      // the account still can't create another for itself
      _shouldBeLimited(await api.post('/profile-agents', {account, profile}));
    });
    it('apply the policy limit to claims', async () => {
      const {data: {profileAgent: {id: id1}}} = await api.post(
        '/profile-agents', {profile});
      const {data: {profileAgent: {id: id2}}} = await api.post(
        '/profile-agents', {profile});
      _setPolicy({profiles: {limits: {profileAgents: 1}}});
      const result = await api.post(`/profile-agents/${id1}/claim`, {account});
      result.status.should.equal(204);
      _shouldBeLimited(
        await api.post(`/profile-agents/${id2}/claim`, {account}));
      // the profile agent was not claimed
      const {data} = await api.get(`/profile-agents/${id2}`, {account});
      should.not.exist(data.profileAgent.account);
      // a repeat claim of an already claimed profile agent still succeeds
      const repeat = await api.post(`/profile-agents/${id1}/claim`, {account});
      repeat.status.should.equal(204);
    });
    it('allow more than the config limit if the policy does', async () => {
      cfg.limits.profileAgents = 1;
      _setPolicy({profiles: {limits: {profileAgents: -1}}});
      (await _createProfile()).status.should.equal(200);
      (await _createProfile()).status.should.equal(200);
    });
    it('use the config limit if the policy has none', async () => {
      cfg.limits.profileAgents = 1;
      _setPolicy({profiles: {defaultProducts: {edv, webkms}}});
      (await _createProfile()).status.should.equal(200);
      _shouldBeLimited(await _createProfile());
      _shouldBeLimited(await api.post('/profile-agents', {account, profile}));
    });
  });
});
