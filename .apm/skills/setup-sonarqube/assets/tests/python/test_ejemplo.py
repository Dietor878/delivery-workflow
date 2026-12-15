def test_fixture_entrega_directorio_vacio(directorio_ejemplo):
    assert directorio_ejemplo.is_dir()
    assert list(directorio_ejemplo.iterdir()) == []
