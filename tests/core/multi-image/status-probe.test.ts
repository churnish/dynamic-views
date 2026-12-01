/**
 * The external image status probe.
 *
 * A native image `error` cannot tell a dead image from a dropped connection, so a worker whose load of a frame fails asks the host for its HTTP status instead. Only an HTTP error status splices the frame out of its card's set; anything else leaves it for the next claim. Any status the host answers is remembered for the plugin session, and a failure with no status is not. These drive the probe through `probeExternalImageStatus`, whose `requestUrl` seam is the only place a test can decide what the host answers.
 */

import { describe, it, expect, vi } from 'vitest';

const requestUrl = vi.hoisted(() => vi.fn());
vi.mock('obsidian', async (importOriginal) => ({
  ...(await importOriginal<typeof import('obsidian')>()),
  requestUrl,
}));

import {
  cleanupStatusProbe,
  initStatusProbe,
  probeExternalImageStatus,
} from '../../../src/core/multi-image/preload';
import {
  deferred,
  mockStatus,
  notFoundError,
  timeoutError,
  usePreloadStubs,
  type StatusResponse,
} from '../../helpers/preload-fixtures';

usePreloadStubs(requestUrl);

/** The method of each `requestUrl` call, in order. */
const methods = (): unknown[] =>
  requestUrl.mock.calls.map(
    ([request]) => (request as { method: string }).method
  );

describe('probeExternalImageStatus', () => {
  it('finds an image dead when the host answers HEAD with an HTTP error status', async () => {
    mockStatus(requestUrl, 404);

    expect(await probeExternalImageStatus('https://host/gone.jpg')).toEqual({
      kind: 'broken',
    });
    // HEAD, so the image itself is never downloaded, and without a throw, so the status comes back on the response
    expect(requestUrl).toHaveBeenCalledExactlyOnceWith({
      url: 'https://host/gone.jpg',
      method: 'HEAD',
      throw: false,
    });
  });

  // The host serves the image, so the native failure lies elsewhere: the frame stays, and the next claim retries it natively
  it.each([200, 304])(
    'leaves an image the host answers HEAD with %i for transient',
    async (status) => {
      mockStatus(requestUrl, status);

      expect(await probeExternalImageStatus('https://host/ok.jpg')).toEqual({
        kind: 'transient',
      });
      expect(methods()).toEqual(['HEAD']);
    }
  );

  // A host that does not support HEAD says nothing about the image with it
  it.each([405, 501])(
    'asks once more with GET when the host answers HEAD with %i, and reads the GET status',
    async (headStatus) => {
      mockStatus(requestUrl, headStatus, 404);

      expect(
        await probeExternalImageStatus('https://host/no-head.jpg')
      ).toEqual({ kind: 'broken' });
      expect(requestUrl).toHaveBeenLastCalledWith({
        url: 'https://host/no-head.jpg',
        method: 'GET',
        throw: false,
      });
      expect(methods()).toEqual(['HEAD', 'GET']);
    }
  );

  it('leaves an image transient when the GET after a refused HEAD succeeds', async () => {
    mockStatus(requestUrl, 405, 200);

    expect(await probeExternalImageStatus('https://host/get-ok.jpg')).toEqual({
      kind: 'transient',
    });
    expect(methods()).toEqual(['HEAD', 'GET']);
  });

  // Any other error status is the host's answer about the image, not about the method
  it('asks no second time for an error status other than 405 or 501', async () => {
    mockStatus(requestUrl, 403);

    expect(
      await probeExternalImageStatus('https://host/forbidden.jpg')
    ).toEqual({ kind: 'broken' });
    expect(methods()).toEqual(['HEAD']);
  });

  it('leaves an image transient when the request fails without a status', async () => {
    requestUrl.mockRejectedValueOnce(timeoutError());

    expect(await probeExternalImageStatus('https://host/timeout.jpg')).toEqual({
      kind: 'transient',
    });
  });

  // Desktop rejects a network failure with a bare string, not an Error
  it('leaves an image transient when the request rejects with a bare string', async () => {
    requestUrl.mockRejectedValueOnce('net::ERR_CONNECTION_RESET');

    expect(await probeExternalImageStatus('https://host/reset.jpg')).toEqual({
      kind: 'transient',
    });
  });

  // requestUrl throws its status when `throw: false` is not honored, and that status is still the host's answer
  it('finds an image dead when the request rejects carrying an HTTP error status', async () => {
    requestUrl.mockRejectedValueOnce(notFoundError());

    expect(await probeExternalImageStatus('https://host/thrown.jpg')).toEqual({
      kind: 'broken',
    });
  });

  it('probes no vault image, which its worker reports broken itself', async () => {
    expect(await probeExternalImageStatus('app://local/a.png')).toEqual({
      kind: 'transient',
    });
    expect(requestUrl).not.toHaveBeenCalled();
  });

  // The preload workers and a demand can both ask about one frame while its probe is still out
  it('hands two concurrent callers the one pending probe', async () => {
    const response = deferred<StatusResponse>();
    requestUrl.mockReturnValueOnce(response.promise);

    const first = probeExternalImageStatus('https://host/shared.jpg');
    const second = probeExternalImageStatus('https://host/shared.jpg');
    response.resolve({ status: 404 });
    const results = await Promise.all([first, second]);

    expect(requestUrl).toHaveBeenCalledTimes(1);
    expect(results).toEqual([{ kind: 'broken' }, { kind: 'broken' }]);
  });

  // An HTTP error status is the host's answer about the image itself, so it holds for the plugin session
  it('answers a URL already found dead without a second request', async () => {
    mockStatus(requestUrl, 404);
    await probeExternalImageStatus('https://host/dead.jpg');

    expect(await probeExternalImageStatus('https://host/dead.jpg')).toEqual({
      kind: 'broken',
    });
    expect(requestUrl).toHaveBeenCalledTimes(1);
  });

  // A status below 400 is the host's answer too: the image exists, so each claim retrying the frame natively asks the host nothing new
  it.each([200, 304])(
    'answers a URL the host answered with %i transient without a second request',
    async (status) => {
      mockStatus(requestUrl, status, 404);
      await probeExternalImageStatus('https://host/refused.jpg');

      for (let i = 0; i < 3; i++) {
        expect(
          await probeExternalImageStatus('https://host/refused.jpg')
        ).toEqual({ kind: 'transient' });
      }
      expect(requestUrl).toHaveBeenCalledTimes(1);
    }
  );

  // A failure with no status is no answer from the host, so a later probe may still reach one
  it.each([
    ['a timeout', timeoutError()],
    ['a bare string', 'net::ERR_CONNECTION_RESET'],
  ])(
    'asks again about a URL whose last probe failed with %s',
    async (_, failure) => {
      requestUrl.mockRejectedValueOnce(failure);
      mockStatus(requestUrl, 404);
      await probeExternalImageStatus('https://host/flaky.jpg');

      expect(await probeExternalImageStatus('https://host/flaky.jpg')).toEqual({
        kind: 'broken',
      });
      expect(requestUrl).toHaveBeenCalledTimes(2);
    }
  );

  it('forgets every answer it remembered once the plugin unloads and loads again', async () => {
    mockStatus(requestUrl, 404, 200, 200, 404);
    await probeExternalImageStatus('https://host/revived.jpg');
    await probeExternalImageStatus('https://host/answered.jpg');
    cleanupStatusProbe();
    initStatusProbe();

    expect(await probeExternalImageStatus('https://host/revived.jpg')).toEqual({
      kind: 'transient',
    });
    expect(await probeExternalImageStatus('https://host/answered.jpg')).toEqual(
      { kind: 'broken' }
    );
    expect(requestUrl).toHaveBeenCalledTimes(4);
  });

  // Unload lands while the request is out: the answer arrives for a module nothing reads any more
  it('records nothing for a probe that cleanupStatusProbe lands in the middle of', async () => {
    const response = deferred<StatusResponse>();
    requestUrl.mockReturnValueOnce(response.promise);

    const pending = probeExternalImageStatus('https://host/unload.jpg');
    cleanupStatusProbe();
    response.resolve({ status: 404 });

    expect(await pending).toEqual({ kind: 'transient' });
    // A caller arriving after the cleanup is turned away without a request
    expect(await probeExternalImageStatus('https://host/late.jpg')).toEqual({
      kind: 'transient',
    });
    expect(requestUrl).toHaveBeenCalledTimes(1);
  });
});
