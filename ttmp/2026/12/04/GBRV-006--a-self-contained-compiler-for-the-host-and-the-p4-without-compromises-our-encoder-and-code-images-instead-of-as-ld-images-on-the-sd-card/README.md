# A self-contained compiler for the host and the P4, without compromises: our encoder and code images instead of as/ld, images on the SD card

This is the document workspace for ticket GBRV-006.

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

- Add documents: `docmgr doc add --ticket GBRV-006 --doc-type design-doc --title "My Design"`
- Import sources: `docmgr import file --ticket GBRV-006 --file /path/to/doc.md`
- Update metadata: `docmgr meta update --ticket GBRV-006 --field Status --value review`
