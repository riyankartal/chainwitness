import { useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FolderSearch, Plus, ShieldCheck } from 'lucide-react'
import { NETWORKS } from '@shared/networks'
import type { InvestigationDto } from '@shared/types'
import { api, errorMessage } from '@/lib/api'
import { fmtDate, shortAddr } from '@/lib/format'
import { Button, Card, CardHeader, Empty, Field, Input, PageHeader, Select, Spinner, Table, Td, Textarea, Th, Notice } from '@/components/ui'
import { StatusBadge } from '@/components/badges'

export function InvestigationsList() {
  const { data, isLoading, error } = useQuery({ queryKey: ['investigations'], queryFn: () => api<{ investigations: InvestigationDto[] }>('/investigations') })
  const nav = useNavigate()
  return (
    <>
      <PageHeader
        title="Investigations"
        subtitle="Every case keeps its own subjects, collected transfers, evidence, findings and versioned analysis history."
        actions={
          <Link to="/investigations/new">
            <Button variant="primary">
              <Plus className="h-3.5 w-3.5" />
              New investigation
            </Button>
          </Link>
        }
      />
      <Card>
        {isLoading && <Spinner />}
        {error && <Empty title="Could not load investigations">{error.message}</Empty>}
        {data && data.investigations.length === 0 && (
          <Empty title="No investigations yet" icon={<FolderSearch className="h-5 w-5" />}>
            Start with a wallet address or a transaction hash on Ethereum Mainnet.
          </Empty>
        )}
        {data && data.investigations.length > 0 && (
          <Table>
            <thead>
              <tr>
                <Th>Title</Th>
                <Th>Subjects</Th>
                <Th>Status</Th>
                <Th className="text-right">Transfers</Th>
                <Th className="text-right">Evidence</Th>
                <Th className="text-right">Findings</Th>
                <Th>Updated</Th>
              </tr>
            </thead>
            <tbody>
              {data.investigations.map((i) => (
                <tr key={i.id} onClick={() => void nav(`/investigations/${i.id}`)} className="cursor-pointer hover:bg-raised/60">
                  <Td>
                    <Link to={`/investigations/${i.id}`} className="font-medium text-ink hover:text-cyan" onClick={(e) => e.stopPropagation()}>
                      {i.title}
                    </Link>
                  </Td>
                  <Td className="font-mono text-mute">{i.subjects.slice(0, 2).map((s) => shortAddr(s.address)).join(', ')}{i.subjects.length > 2 ? ` +${i.subjects.length - 2}` : ''}</Td>
                  <Td><StatusBadge status={i.status} /></Td>
                  <Td className="text-right tabular-nums">{i.counts.transactions}</Td>
                  <Td className="text-right tabular-nums">{i.counts.evidence}</Td>
                  <Td className="text-right tabular-nums">{i.counts.findings}</Td>
                  <Td className="whitespace-nowrap text-mute">{fmtDate(i.updatedAt)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  )
}

const ADDR = /^0x[0-9a-fA-F]{40}$/
const HASH = /^0x[0-9a-fA-F]{64}$/

export function NewInvestigation() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const q = params.get('q') ?? ''
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [network, setNetwork] = useState('ethereum')
  const [address, setAddress] = useState(params.get('address') ?? (ADDR.test(q) ? q : ''))
  const [txHash, setTxHash] = useState(params.get('tx') ?? (HASH.test(q) ? q : ''))
  const [touched, setTouched] = useState(false)

  const errors = useMemo(() => {
    const e: { address?: string; txHash?: string; subject?: string } = {}
    if (address && !ADDR.test(address.trim())) e.address = 'Enter a 42-character address starting with 0x'
    if (txHash && !HASH.test(txHash.trim())) e.txHash = 'Enter a 66-character transaction hash starting with 0x'
    if (!address.trim() && !txHash.trim()) e.subject = 'Provide a wallet address or a transaction hash'
    return e
  }, [address, txHash])

  const create = useMutation({
    mutationFn: () => api<{ investigation: InvestigationDto }>('/investigations', { body: { title: title || undefined, description, network, address: address.trim() || undefined, txHash: txHash.trim() || undefined } }),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['investigations'] })
      void qc.invalidateQueries({ queryKey: ['dashboard'] })
      void nav(`/investigations/${r.investigation.id}?collect=1`)
    },
  })

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (Object.keys(errors).length === 0) create.mutate()
  }

  return (
    <>
      <PageHeader title="New investigation" subtitle="Subjects are validated, then real indexed history is retrieved from the configured data provider. No wallet connection or signature is ever requested." />
      <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <form onSubmit={submit} className="space-y-4 p-4">
            <Field label="Investigation title" hint="Optional. Defaults to the subject address.">
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={140} placeholder="e.g. Treasury outflows, Q4 incident" />
            </Field>
            <Field label="Description">
              <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} maxLength={4000} placeholder="Scope, hypothesis, who requested the review" />
            </Field>
            <Field label="Network">
              <Select value={network} onChange={(e) => setNetwork(e.target.value)}>
                {Object.values(NETWORKS).map((n) => (
                  <option key={n.id} value={n.id}>{n.name}</option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Wallet address" error={touched ? (errors.address ?? errors.subject) : undefined}>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x..." className="font-mono" spellCheck={false} />
              </Field>
              <Field label="Transaction hash" hint="With no address, the sender and recipient become subjects." error={touched ? errors.txHash : undefined}>
                <Input value={txHash} onChange={(e) => setTxHash(e.target.value)} placeholder="0x..." className="font-mono" spellCheck={false} />
              </Field>
            </div>
            {create.error && <Notice tone="bad">{errorMessage(create.error)}</Notice>}
            <div className="flex justify-end gap-2 pt-1">
              <Button type="button" variant="ghost" onClick={() => void nav(-1)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={create.isPending}>Create investigation</Button>
            </div>
          </form>
        </Card>
        <Card className="self-start">
          <CardHeader title="What happens next" />
          <ol className="space-y-3 p-4 text-xs text-mute">
            {['Addresses are validated against EIP-55 checksums.', 'Native transactions and token transfers are retrieved from the indexed provider.', 'Deterministic rules run and every finding cites its exact rule and transactions.', 'You choose which transactions to preserve as hashed evidence.'].map((t, i) => (
              <li key={t} className="flex gap-2.5">
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-line-strong text-2xs text-cyan">{i + 1}</span>
                {t}
              </li>
            ))}
          </ol>
          <div className="flex items-center gap-2 border-t border-line px-4 py-3 text-xs text-mute">
            <ShieldCheck className="h-3.5 w-3.5 text-cyan" />
            Read-only: ChainWitness never touches your funds or keys.
          </div>
        </Card>
      </div>
    </>
  )
}
