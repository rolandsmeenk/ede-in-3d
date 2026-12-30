"""VRI evidence, including synthetic decoded MAPEM cases isolated from the shipped model."""
from copy import deepcopy
from pathlib import Path
import math
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from ede_vri import (apply_vri, apply_reviews, load_registers, decode_map, map_match, installations,
                     Frame, load_scene_metadata, read_json, REVIEWS, ROOT)


class EvidenceTest(unittest.TestCase):
    def setUp(self):
        self.frame = Frame(load_scene_metadata()['lonLatAffine'])
        self.hw = read_json(ROOT/'assets/ede-signal-hardware.json')
        self.rows = read_json(REVIEWS)
        self.heads = self.hw['heads']

    def test_repeatable(self):
        original = deepcopy(self.hw)
        self.assertEqual(apply_vri(self.hw), original)
        self.assertEqual(sum('visual' in h for h in self.heads), 6)
        self.assertTrue(all('arrow' not in h or h.get('optics') or h.get('visual') or
                            h.get('photoArrow') for h in self.heads))

    def test_no_coordinate_guess_or_ambiguous_nearest_installation(self):
        with self.assertRaises(ValueError):
            load_registers(self.frame, {'crs':'EPSG:28992','sources':[
                {'source':'Ede','records':[{'id':1,'point':[5.7,52.1]}]}]})
        head = {'anchor':[1,1],'point':[5,1]}
        self.assertEqual(installations(head, {'Ede':[('1',[5,1]),('2',[7,1])]}), [])
        self.assertEqual(installations(head, {'Ede':[('1',[5,1]),('1',[7,1])]}), ['Ede:1'])

    def test_stale_sequence_and_contradiction_rejected(self):
        row = self.rows[0]
        with self.assertRaisesRegex(ValueError,'Changed VRI layout'):
            apply_reviews(self.heads, [dict(row, heads=row['heads'][::-1])])
        with self.assertRaisesRegex(ValueError,'Conflicting'):
            apply_reviews(self.heads, [dict(row, types=['right','full','full','left'])])

    def test_auxiliary_requires_plan(self):
        row = self.rows[1]
        extra = {'direction':'right','side':'right','phases':['red']}
        row['auxiliary'] = [None,extra]
        with self.assertRaisesRegex(ValueError,'auxiliary'):
            apply_reviews(self.heads,[row])
        plan = dict(row,kind='drawing',provider='test',sheet='synthetic')
        for phases in ([], {'red':True}, ['unknown']):
            with self.assertRaisesRegex(ValueError,'auxiliary'):
                apply_reviews(self.heads,[dict(plan,auxiliary=[None,dict(extra,phases=phases)])])
        apply_reviews(self.heads,[plan])
        h = next(x for x in self.heads if x['source']==row['heads'][1])
        self.assertEqual(h['greenArrow'],extra)
        self.assertNotIn('arrow',h)
        apply_vri(self.hw)
        self.assertNotIn('greenArrow',h)

    def test_map_node_offsets_and_group_are_not_optical_evidence(self):
        lane={'laneID':2,'ingressApproach':1,'laneAttributes':{'laneType':{'vehicle':'00000000'}},
              'nodeList':{'nodes':[{'delta':{'node-XY2':{'x':100,'y':0}}},
                                   {'delta':{'node-XY3':{'x':0,'y':-800}}}]},
              'connectsTo':[{'connectingLane':{'lane':3},'signalGroup':7}]}
        j={'refPoint':{'lat':520500000,'long':56500000},'id':{'region':100,'id':111},
           'revision':4,'laneSet':[lane,{'laneID':3,'egressApproach':2}]}
        record, = decode_map({'map':{'intersections':[j]}},self.frame)
        a,b = record['points']
        self.assertAlmostEqual(math.dist(a,b),8,delta=.1)
        self.assertAlmostEqual(math.dist(a,self.frame.lon_lat_to_scene(5.65,52.05)),1,delta=.05)
        head={'point':a,'mount':'overhead','heading':math.atan2(b[0]-a[0], b[1]-a[1]),'level':0}
        self.assertEqual(map_match(head,[record]),{'intersection':'100/111','revision':4,'lane':2,
                                                  'connections':[{'lane':3,'group':7}]})
        self.assertIsNone(map_match(head,[record,dict(record,lane=4)]))
        self.assertIsNone(map_match(dict(head,heading=head['heading']+math.pi),[record]))
        self.assertIsNone(map_match(dict(head,level=1),[record]))
        lane['laneAttributes']['laneType']={'crosswalk':{}}
        self.assertFalse(decode_map({'intersections':[j]},self.frame))
