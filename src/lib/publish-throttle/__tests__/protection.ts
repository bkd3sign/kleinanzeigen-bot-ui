import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';

/** Root config with the publish protection switched on and no limit: stops, brakes and holds only act with the switch on, which is off by default. */
export function protectionOn(dir: string, over: Record<string, unknown> = {}): void {
  fs.writeFileSync(path.join(dir, 'config.yaml'), yaml.dump({
    publish_limit: { enabled: true, per_window: null, window_hours: 3, scope: 'shared', resume_at_percent: 100, captcha_resume_hours: 6, ...over },
  }));
}
