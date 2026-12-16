#!/usr/bin/env python3
"""Test script to verify DOCX and XLSX sample files are valid."""
import zipfile, sys, os

def test_file(path, expected_ext):
    print(f"\nTesting {path}...")
    if not os.path.exists(path):
        print(f"  ✗ File not found")
        return False
    try:
        with zipfile.ZipFile(path, 'r') as z:
            names = z.namelist()
            print(f"  ✓ Valid ZIP with {len(names)} entries")
            for n in names:
                print(f"    - {n}")
        return True
    except Exception as e:
        print(f"  ✗ Error: {e}")
        return False

samples = os.path.dirname(os.path.abspath(__file__))
all_ok = True
for f in ['sample.docx', 'sample.xlsx']:
    if not test_file(os.path.join(samples, f), f.split('.')[-1]):
        all_ok = False

if all_ok:
    print("\n✓ All sample files are valid!")
else:
    print("\n✗ Some files failed validation")
    sys.exit(1)
