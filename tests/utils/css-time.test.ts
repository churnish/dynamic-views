import { parseCssTimeMs } from '../../src/utils/css-time';

describe('parseCssTimeMs', () => {
  it.each([
    ['300ms', 300],
    ['0.5s', 500],
    ['.25s', 250],
    ['2S', 2000],
    ['140MS', 140],
    [' 300ms ', 300],
    ['0s', 0],
  ])('reads %j as %d ms', (value, expected) => {
    expect(parseCssTimeMs(value)).toBe(expected);
  });

  it.each(['', 'auto', '300', '-1s', '1e3ms', 'calc(1s + 1ms)', 's', '.ms'])(
    'reads %j as no time at all',
    (value) => {
      expect(parseCssTimeMs(value)).toBeNull();
    }
  );
});
