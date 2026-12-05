"""Fetch the real mouse Gria2 mRNA (GluA2, an AMPA receptor subunit) from NCBI and write web/public/data/gene/gria2.json.

The DNA -> RNA -> protein level plays this sequence. Checks: the coding sequence must translate to NCBI's own
protein translation, and codon 607 (the Q/R editing site, inside ...SLGAFM[Q]QG...) must be CAG.

    python3 scripts/build_gene.py
"""
import json, re, urllib.request
from pathlib import Path

ACC = 'NM_013540.4'  # Mus musculus Gria2, transcript variant 2 (RefSeq)
GENE_ID = '14800'
EUTILS = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils'
OUT = Path(__file__).resolve().parent.parent / 'web/public/data/gene/gria2.json'

def get(url): return urllib.request.urlopen(url, timeout=60).read().decode()

gb = get(f'{EUTILS}/efetch.fcgi?db=nuccore&id={ACC}&rettype=gb&retmode=text')
gene = json.loads(get(f'{EUTILS}/esummary.fcgi?db=gene&id={GENE_ID}&retmode=json'))['result'][GENE_ID]['genomicinfo'][0]

seq = re.sub(r'[^acgt]', '', gb.split('ORIGIN')[1]).upper()
exons = [(int(a), int(b)) for a, b in re.findall(r'^     exon {12}(\d+)\.\.(\d+)', gb, re.M)]
c0, c1 = map(int, re.search(r'^     CDS {13}(\d+)\.\.(\d+)', gb, re.M).groups())
cds = seq[c0 - 1:c1]
ncbi_prot = re.sub(r'\s', '', gb.split('/translation="')[1].split('"')[0])

B, AA = 'TCAG', 'FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG'
code = {x + y + z: AA[16 * i + 4 * j + k] for i, x in enumerate(B) for j, y in enumerate(B) for k, z in enumerate(B)}
prot = ''.join(code[cds[k:k + 3]] for k in range(0, len(cds), 3))
assert prot.endswith('*') and prot[:-1] == ncbi_prot, 'translation does not match NCBI'
qr = ncbi_prot.find('SLGAFMQQG') + 6  # 0-based residue index of the Q/R site
assert qr == 606 and cds[3 * qr:3 * qr + 3] == 'CAG', (qr, cds[3 * qr:3 * qr + 3])

# exon boundaries inside the coding sequence (0-based, in nucleotides of the CDS)
cut = [max(0, min(len(cds), b - (c0 - 1))) for a, b in exons]
cds_exons = []
start = 0
for b in cut:
    if b > start: cds_exons.append([start, b]); start = b

# genomic DNA from this transcript's start site: find exon 1 on chromosome 3 (the gene is on the minus strand)
top = int(gene['chrstart'])
win = re.sub(r'\s', '', ''.join(get(f'{EUTILS}/efetch.fcgi?db=nuccore&id={gene["chraccver"]}&seq_start={top - 12000}&seq_stop={top}&strand=2&rettype=fasta&retmode=text').split('\n')[1:])).upper()
tss = win.find(seq[:40]); assert tss >= 0, 'exon 1 not found on the chromosome'
genomic = win[tss:tss + 1000]
e1 = exons[0][1]
assert genomic[:e1] == seq[:e1] and genomic[e1:e1 + 2] == 'GT', 'exon 1 / splice donor mismatch'

OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_text(json.dumps({
    'source': f'NCBI RefSeq {ACC} (mRNA) and Gene {GENE_ID}',
    'gene': 'Gria2', 'protein': 'GluA2 (glutamate receptor 2, AMPA type), isoform 2 precursor', 'species': 'Mus musculus',
    'chromosome': gene['chrloc'], 'genomic_span_bp': abs(int(gene['chrstop']) - int(gene['chrstart'])) + 1,
    'gene_exons': int(gene['exoncount']), 'transcript_exons': len(exons), 'mrna_length': len(seq),
    'utr5': c0 - 1, 'cds': cds, 'protein_seq': ncbi_prot, 'cds_exons': cds_exons,
    'signal_peptide': 21, 'qr_site': qr,
    'genomic_from_tss': genomic, 'genomic_note': f'{gene["chraccver"]} minus strand, from the transcription start of {ACC} (coordinate {top - tss}); exon 1 is the first {e1} letters, then intron 1',
    'exon1_length': e1,
}, indent=1))
print(f'wrote {OUT}: cds {len(cds)} nt, {len(ncbi_prot)} aa, span {abs(int(gene["chrstop"]) - int(gene["chrstart"])) + 1} bp, Q/R at {qr + 1}')
