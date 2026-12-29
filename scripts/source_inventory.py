"""Private review records only. Never use a research match as a licence."""
from copy import deepcopy


def inventory(metadata, original):
    return {
        "original_name": original["name"],
        "source": original.get("source"),
        "source_url": metadata.get("source_url") or None,
        "source_date": metadata.get("source_date") or None,
        "license": metadata.get("license") or None,
        "original_sources": deepcopy(original.get("sources", [])),
        "sources": deepcopy(metadata.get("sources", [])),
        "rights_confirmed": metadata.get("rights_confirmed") is True,
        "permission_evidence": metadata.get("permission_evidence") or None,
        "attribution": metadata.get("attribution") or None,
    }
