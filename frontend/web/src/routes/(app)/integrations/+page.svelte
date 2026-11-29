<script lang="ts">
  import { enhance } from '$app/forms';
  import type { SubmitFunction } from '$app/forms';
  import { invalidate } from '$app/navigation';
  import { formatDateTime } from '#lib/format.ts';
  import { useAppState } from '#lib/state/app-state.svelte.ts';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  const app = useAppState();

  const connectionFor = (providerId: string) => data.connections.find((c) => c.provider === providerId && c.status === 'CONNECTED') ?? null;
  const activityNames = $derived(Object.fromEntries(data.activities.map((a) => [a.id, a.name])));
  const created = $derived(form && 'connection' in form ? (form.connection as { providerName: string; webhookPath: string; webhookSecret?: string }) : null);

  const statusBadge = { RECEIVED: 'badge-warning', NORMALIZED: 'badge-success', REJECTED: 'badge-danger' } as const;

  const notify: SubmitFunction = () => async ({ result, update }) => {
    await update({ reset: false });
    if (result.type === 'success') {
      const d = result.data as { action: string; status?: string; duplicate?: boolean; metric?: string; value?: number };
      if (d.action === 'simulate') {
        app.toast('device', 'Device event sent', `${d.metric} = ${d.value} · webhook ${d.duplicate ? 'duplicate' : 'accepted'} (${d.status})`);
        // the event is processed asynchronously (EventBridge -> Lambda -> SQS): re-check its status shortly
        setTimeout(() => void invalidate('app:integrations'), 1500);
        setTimeout(() => void invalidate('app:integrations'), 4000);
      }
      if (d.action === 'disconnect') app.toast('info', 'Integration disconnected');
      if (d.action === 'connect') app.toast('success', 'Integration connected');
    } else if (result.type === 'failure') {
      app.toast('error', 'Action failed', (result.data as { error?: string } | undefined)?.error);
    }
  };
</script>

<svelte:head><title>Integrations · HabitLoop</title></svelte:head>

<div class="stack">
  <div>
    <h1>Integrations</h1>
    <p class="muted">
      Connect wearables and partner apps. Their events arrive at the Integration Service webhook, are validated and normalised by a Lambda
      function via EventBridge, and automatically mark your mapped activities as done.
    </p>
  </div>

  {#if created}
    <div class="alert alert-success">
      <strong>{created.providerName} connected.</strong> Partner webhook: <code>{created.webhookPath}</code><br />
      Signing secret (shown once): <code>{created.webhookSecret}</code>
    </div>
  {/if}
  {#if form && 'error' in form}<p class="alert alert-error" role="alert">{form.error}</p>{/if}

  <div class="grid grid-2">
    {#each data.providers as provider (provider.id)}
      {@const connection = connectionFor(provider.id)}
      <hl-partner-tile {provider} {connection} {activityNames}>
        <div slot="actions" class="tile-actions">
          {#if connection}
            <form method="POST" action="?/simulate" use:enhance={notify} class="row">
              <input type="hidden" name="connectionId" value={connection.id} />
              <select name="metric" aria-label="Metric">
                {#each provider.metrics as m (m.key)}<option value={m.key}>{m.label} ({m.unit})</option>{/each}
              </select>
              <input type="number" name="value" aria-label="Value" min="0" step="any" value={provider.metrics[0].defaultThreshold + Math.round(provider.metrics[0].defaultThreshold * 0.1)} />
              <button class="btn btn-sm btn-primary">⌚ Send device event</button>
            </form>
            <form method="POST" action="?/disconnect" use:enhance={notify}>
              <input type="hidden" name="connectionId" value={connection.id} />
              <button class="btn btn-sm btn-ghost">Disconnect</button>
            </form>
          {:else if data.activities.length === 0}
            <p class="muted small">Create an activity first, then map this device's metrics to it.</p>
          {:else}
            <details>
              <summary class="btn btn-sm">Connect…</summary>
              <form method="POST" action="?/connect" use:enhance={notify} class="stack connect">
                <input type="hidden" name="provider" value={provider.id} />
                {#each provider.metrics as m (m.key)}
                  <div class="mapping">
                    <label class="field">
                      <span>{m.label} → activity</span>
                      <select name="activity_{m.key}">
                        <option value="">Don't sync</option>
                        {#each data.activities as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
                      </select>
                    </label>
                    <label class="field">
                      <span>Done when ≥ ({m.unit})</span>
                      <input type="number" name="threshold_{m.key}" min="0" step="any" value={m.defaultThreshold} />
                    </label>
                  </div>
                {/each}
                <div><button class="btn btn-primary btn-sm">Authorize &amp; connect</button></div>
                <p class="muted small">Demo: authorization with the partner is simulated; HabitLoop issues a per-connection webhook signing secret.</p>
              </form>
            </details>
          {/if}
        </div>
      </hl-partner-tile>
    {/each}
  </div>

  <section class="card">
    <div class="card-header">
      <h2>Partner event log</h2>
      <button class="btn btn-sm" type="button" onclick={() => invalidate('app:integrations')}>↻ Refresh</button>
    </div>
    {#if data.events.length === 0}
      <p class="muted small">No device events yet. Connect a provider and send a test event.</p>
    {:else}
      <div class="table-wrap">
        <table class="table">
          <thead><tr><th>Received</th><th>Provider</th><th>Event id</th><th>Status</th><th>Result</th></tr></thead>
          <tbody>
            {#each data.events as e (e.id)}
              <tr>
                <td>{formatDateTime(e.receivedAt, data.user.timezone)}</td>
                <td>{e.provider}</td>
                <td class="mono">{e.externalEventId.slice(0, 14)}</td>
                <td><span class="badge {statusBadge[e.status]}">{e.status}</span></td>
                <td class="muted">{e.summary ?? e.reasons?.join('; ') ?? 'processing…'}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>
</div>

<style>
  .tile-actions {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .tile-actions select,
  .tile-actions input[type='number'] {
    width: auto;
    flex: 1;
    min-width: 7rem;
  }
  .connect {
    margin-top: 0.75rem;
  }
  .mapping {
    display: grid;
    grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
    gap: 0.5rem;
  }
  details summary {
    list-style: none;
    display: inline-flex;
  }
  details summary::-webkit-details-marker {
    display: none;
  }
  code {
    background: #fff;
    padding: 0.05rem 0.35rem;
    border-radius: 6px;
    word-break: break-all;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.8rem;
  }
</style>
