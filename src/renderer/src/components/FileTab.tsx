import { memo, useMemo } from 'react'
import CodeLinkView from './CodeLinkView'

interface FileTabProps {
  active: boolean
  id: number
  root: string
  path: string
  line?: number
  lineKey?: number
  onOpenCommit: (cwd: string, hash: string) => void
}

function FileTab({
  active,
  id,
  root,
  path,
  line,
  lineKey,
  onOpenCommit
}: FileTabProps): React.JSX.Element {
  const target = useMemo(
    () => ({ root, path, line, key: lineKey ?? id }),
    [root, path, line, lineKey, id]
  )
  return <CodeLinkView active={active} target={target} onOpenCommit={onOpenCommit} wholeFile />
}

export default memo(FileTab)
