/*!
 * Copyright (c) 2020-2025 Digital Bazaar, Inc. All rights reserved.
 */
import * as helpers from './helpers.js';
import {meters as bedrockMeters} from '@bedrock/meter';
import {config} from '@bedrock/core';
// apisauce is a wrapper around axios that provides improved error handling
import {create} from 'apisauce';
import https from 'node:https';
import {mockData} from './mock.data.js';
import {
  processMeterCreationConfig
} from '@bedrock/profile-http/lib/zcapClient.js';

let accounts;
let api;

describe('profiles', () => {
  // mock session authentication for delegations endpoint
  let passportStub;
  before(async () => {
    await helpers.prepareDatabase(mockData);
    passportStub = helpers.stubPassport();
    accounts = mockData.accounts;
    const baseURL = `https://${config.server.host}`;
    api = create({
      baseURL,
      headers: {Accept: 'application/ld+json, application/json'},
      httpsAgent: new https.Agent({rejectUnauthorized: false})
    });
  });
  after(async () => {
    passportStub.restore();
  });

  describe('POST /profiles (create a new profile)', () => {
    afterEach(async () => {
      await helpers.removeCollections(['profile-profileAgent']);
    });
    it('successfully create a new profile', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethod = 'v1';
      let result;
      let error;
      try {
        result = await api.post('/profiles', {account, didMethod});
      } catch(e) {
        error = e;
      }
      assertNoError(error);
      should.exist(result);
      result.status.should.equal(200);
      result.ok.should.equal(true);
      result.data.id.should.be.a('string');
      result.data.id.startsWith('did:v1').should.equal(true);

      const {meters, id: profileId} = result.data;
      _shouldHaveMeters({meters, profileId});
    });
    it('create meters for additional products', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethod = 'v1';
      const {defaultProducts} = config['profile-http'];
      const serviceTypes = [
        'vc-issuer', 'vc-verifier', 'vc-workflow', 'vc-status'
      ];
      let result;
      let error;
      try {
        for(const type of serviceTypes) {
          defaultProducts[type] = mockData.productIdMap.get(type);
        }
        result = await api.post('/profiles', {account, didMethod});
      } catch(e) {
        error = e;
      } finally {
        for(const type of serviceTypes) {
          delete defaultProducts[type];
        }
      }
      assertNoError(error);
      result.status.should.equal(200);
      const {meters, id: profileId} = result.data;
      meters.should.have.length(6);
      for(const type of serviceTypes) {
        const {meter} = meters.find(m => m.meter.serviceType === type);
        meter.profile.should.equal(profileId);
        meter.referenceId.should.equal(`profile:core:${type}`);
        const id = meter.id.split('/').pop();
        const record = await bedrockMeters.get({id});
        record.meter.controller.should.equal(profileId);
        record.meter.product.id.should.equal(mockData.productIdMap.get(type));
      }

      result = await api.get(`/profile-agents/?account=${account}`);
      result.status.should.equal(200);
      const [{profileMeters}] = result.data;
      profileMeters.should.have.length(6);
      const ids = profileMeters.map(({meter}) => meter.id);
      for(const {meter} of meters) {
        ids.should.include(meter.id);
      }
    });
    it('create a meter for another configured product', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethod = 'v1';
      const {defaultProducts} = config['profile-http'];
      const productId = mockData.productIdMap.get('refreshing');
      let result;
      let error;
      try {
        defaultProducts.refreshing = productId;
        result = await api.post('/profiles', {account, didMethod});
      } catch(e) {
        error = e;
      } finally {
        delete defaultProducts.refreshing;
      }
      assertNoError(error);
      result.status.should.equal(200);
      const {meters, id: profileId} = result.data;
      meters.should.have.length(3);
      const {meter} = meters.find(m => m.meter.serviceType === 'refreshing');
      meter.referenceId.should.equal('profile:core:refreshing');
      const id = meter.id.split('/').pop();
      const record = await bedrockMeters.get({id});
      record.meter.controller.should.equal(profileId);
      record.meter.product.id.should.equal(productId);
    });
    it('create a new profile with didMethod and didOptions', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethod = 'v1';
      const didOptions = {mode: 'test'};
      let result;
      let error;
      try {
        result = await api.post('/profiles', {account, didMethod, didOptions});
      } catch(e) {
        error = e;
      }
      assertNoError(error);
      should.exist(result);
      result.status.should.equal(200);
      result.ok.should.equal(true);
      result.data.id.should.be.a('string');
      result.data.id.startsWith('did:v1').should.equal(true);

      const {meters, id: profileId} = result.data;
      _shouldHaveMeters({meters, profileId});
    });
    it('create a new profile with didMethods "v1" and "key"', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethods = ['v1', 'key'];
      const didOptions = {mode: 'test'};

      for(const didMethod of didMethods) {
        let result;
        let error;
        try {
          result = await api.post('/profiles',
            {account, didMethod, didOptions});
        } catch(e) {
          error = e;
        }
        assertNoError(error);
        should.exist(result);
        result.status.should.equal(200);
        result.ok.should.equal(true);
        result.data.id.should.be.a('string');

        const {meters, id: profileId} = result.data;
        _shouldHaveMeters({meters, profileId});
      }
    });
    it('throws error when didMethod is not "v1" or "key"', async () => {
      const {account: {id: account}} = accounts['alpha@example.com'];
      const didMethod = 'not-v1-or-key';
      const didOptions = {mode: 'test'};

      const result = await api.post('/profiles',
        {account, didMethod, didOptions});

      should.exist(result);
      result.status.should.equal(500);
    });
    it('throws error when there is no account', async () => {
      let account;
      let result;
      let error;
      try {
        result = await api.post('/profiles', {account});
      } catch(e) {
        error = e;
      }
      assertNoError(error);
      should.exist(result);
      result.status.should.equal(400);
      result.ok.should.equal(false);
      result.data.message.should.equal(
        'A validation error occurred in the \'Account Query\' validator.');
    });
    it('throws error when account is not authorized', async () => {
      let result;
      let error;
      try {
        result = await api.post('/profiles', {account: '123'});
      } catch(e) {
        error = e;
      }
      assertNoError(error);
      should.exist(result);
      result.status.should.equal(403);
      result.ok.should.equal(false);
      result.data.message.should.equal('The "account" is not authorized.');
    });

    describe('meter creation zcaps', () => {
      const cfg = config['profile-http'];
      const {meterCreationAllowList} = config['meter-http'];
      const {
        edvMeterCreationZcap, webKmsMeterCreationZcap, meterCreationZcaps
      } = cfg;
      before(() => {
        cfg.defaultProducts['vc-issuer'] =
          mockData.productIdMap.get('vc-issuer');
      });
      after(() => {
        delete cfg.defaultProducts['vc-issuer'];
      });
      afterEach(() => {
        config['meter-http'].meterCreationAllowList = meterCreationAllowList;
        cfg.edvMeterCreationZcap = edvMeterCreationZcap;
        cfg.webKmsMeterCreationZcap = webKmsMeterCreationZcap;
        cfg.meterCreationZcaps = meterCreationZcaps;
        processMeterCreationConfig();
      });
      it('use the zcap configured for each service type', async () => {
        const {account: {id: account}} = accounts['alpha@example.com'];
        const didMethod = 'v1';
        const {meterCreationZcap, meterCreator} = mockData;
        config['meter-http'].meterCreationAllowList = [meterCreator];
        cfg.meterCreationZcaps = {
          edv: meterCreationZcap,
          webkms: meterCreationZcap,
          'vc-issuer': meterCreationZcap
        };
        // ignore the old settings when the map has a zcap for the service
        cfg.edvMeterCreationZcap = '{}';
        cfg.webKmsMeterCreationZcap = '{}';
        processMeterCreationConfig();

        const result = await api.post('/profiles', {account, didMethod});
        result.status.should.equal(200);
        result.data.meters.should.have.length(3);
      });
      it('use the existing EDV and WebKMS zcaps as defaults', async () => {
        const {account: {id: account}} = accounts['alpha@example.com'];
        const didMethod = 'v1';
        const {meterCreationZcap, meterCreator} = mockData;
        config['meter-http'].meterCreationAllowList = [meterCreator];
        cfg.meterCreationZcaps = {'vc-issuer': meterCreationZcap};
        cfg.edvMeterCreationZcap = meterCreationZcap;
        cfg.webKmsMeterCreationZcap = meterCreationZcap;
        processMeterCreationConfig();

        const result = await api.post('/profiles', {account, didMethod});
        result.status.should.equal(200);
        result.data.meters.should.have.length(3);
      });
      it('reject an unauthorized issuer meter zcap', async () => {
        const {account: {id: account}} = accounts['alpha@example.com'];
        const didMethod = 'v1';
        // the app can invoke the root zcap, but the delegator cannot
        cfg.meterCreationZcaps = {'vc-issuer': mockData.meterCreationZcap};
        processMeterCreationConfig();

        const result = await api.post('/profiles', {account, didMethod});
        result.status.should.equal(500);
        result.data.name.should.equal('OperationError');
      });
    });
  }); // end create a new profile
});

function _shouldHaveMeters({meters, profileId}) {
  meters.should.be.an('array');
  meters.should.have.length(2);
  const {meter: edvMeter} = meters.find(
    m => m.meter.serviceType === 'edv');
  edvMeter.id.should.be.a('string');
  edvMeter.profile.should.equal(profileId);
  edvMeter.serviceType.should.equal('edv');
  edvMeter.referenceId.should.equal('profile:core:edv');
  const {meter: kmsMeter} = meters.find(
    m => m.meter.serviceType === 'webkms');
  kmsMeter.id.should.be.a('string');
  kmsMeter.profile.should.equal(profileId);
  kmsMeter.serviceType.should.equal('webkms');
  kmsMeter.referenceId.should.equal('profile:core:webkms');
}
