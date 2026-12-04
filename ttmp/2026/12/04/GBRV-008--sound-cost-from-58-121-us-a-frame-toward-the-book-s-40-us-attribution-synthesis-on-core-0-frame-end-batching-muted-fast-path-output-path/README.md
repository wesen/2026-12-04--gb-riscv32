# Sound cost: from 58-121 us a frame toward the book's 40 us (attribution, synthesis on core 0, frame-end batching, muted fast path, output path)

This is the document workspace for ticket GBRV-008.

## Structure

- **design/**: Design documents and architecture notes
- **reference/**: Reference documentation and API contracts
- **playbooks/**: Operational playbooks and procedures
- **scripts/**: Utility scripts and automation
- **sources/**: External sources and imported documents
- **various/**: Scratch or meeting notes, working notes
- **archive/**: Optional space for deprecated or reference-only artifacts

## Getting Started

Use docmgr commands to manage this workspace:

- Add documents: `docmgr doc add --ticket GBRV-008 --doc-type design-doc --title "My Design"`
- Import sources: `docmgr import file --ticket GBRV-008 --file /path/to/doc.md`
- Update metadata: `docmgr meta update --ticket GBRV-008 --field Status --value review`
