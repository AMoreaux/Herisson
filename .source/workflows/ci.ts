// Manual preflight for the first Source PR. No secrets or write permissions.
import { defineWorkflow, manual } from '@tanstack-source/ci'
import { egress } from '../egress.ts'

let ci = defineWorkflow('ci', { on: [manual()] })
for (const [name, hosts] of Object.entries(egress)) {
  ci = ci.job(name, {
    image: ['browsers', 'site', 'terrain', 'camps', 'adventure'].includes(name) ? 'browser' : 'node',
    timeoutMinutes: 5,
    egress: hosts,
    steps: [
      { name: 'Check the runner', run: 'node --version && npm --version && python3 --version && git --version' },
      { name: 'Check dependency hosts', run: hosts.map(host =>
        `curl --head --silent --show-error --max-time 20 --retry 2 -o /dev/null -w '%{http_code} %{url_effective}\\n' https://${host}/`
      ).join('\n') },
    ],
  })
}
export default ci
